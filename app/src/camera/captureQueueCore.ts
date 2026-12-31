import { isAspectRatioId, type AspectRatioId } from './aspect';
import type { LibraryPermissionOutcome } from './libraryPermission';

export const MAX_CAPTURE_QUEUE = 6;

export type CaptureShotStatus = 'queued' | 'processing' | 'saved' | 'retryable' | 'needsCheck';

export interface CaptureShotRecord {
  shotId: string;
  status: CaptureShotStatus;
  /** 相对于持久化暂存目录的路径，例如 `shots/shot-1.jpg`。 */
  relativePath: string;
  aspectRatio: AspectRatioId;
  isLandscape: boolean;
  targetAspect: number;
  zoom: number;
  createdAtMs: number;
  cropFallback: boolean;
  /** 索引丢失时无法推断原画幅，用户确认后只保存原图。 */
  originalOnly?: boolean;
  errorMessage?: string;
}

export interface CaptureQueueDeps {
  persistQueue: (records: CaptureShotRecord[]) => Promise<void>;
  resolveUri: (relativePath: string) => string;
  fileExists: (relativePath: string) => Promise<boolean>;
  deleteFile: (relativePath: string) => Promise<void>;
  cropToAspect: (uri: string, targetAspect: number) => Promise<string>;
  ensurePermission: () => Promise<LibraryPermissionOutcome>;
  saveToLibrary: (uri: string) => Promise<void>;
}

export function shotIdFromPath(path: string): string | null {
  return /^shots\/([a-zA-Z0-9_-]+)\.jpg$/.exec(path)?.[1] ?? null;
}

/** 索引损坏时不要用不可信路径操作文件，留给暂存目录对账。 */
export function parseQueueIndex(json: string): CaptureShotRecord[] | null {
  try {
    const rows: unknown = JSON.parse(json);
    if (!Array.isArray(rows)) return null;
    const seen = new Set<string>();
    for (const row of rows) {
      if (!row || typeof row.relativePath !== 'string' || typeof row.shotId !== 'string' ||
          shotIdFromPath(row.relativePath) !== row.shotId || seen.has(row.shotId) ||
          !['queued', 'processing', 'saved', 'retryable', 'needsCheck'].includes(row.status) ||
          !isAspectRatioId(row.aspectRatio) || typeof row.isLandscape !== 'boolean' ||
          !Number.isFinite(row.createdAtMs) || !Number.isFinite(row.zoom) ||
          !Number.isFinite(row.targetAspect) || (!row.originalOnly && row.targetAspect <= 0) ||
          typeof row.cropFallback !== 'boolean' ||
          (row.originalOnly != null && typeof row.originalOnly !== 'boolean') ||
          (row.errorMessage != null && typeof row.errorMessage !== 'string')) {
        return null;
      }
      seen.add(row.shotId);
    }
    return rows;
  } catch {
    return null;
  }
}

/** 仅统计尚未确认保存的在途/待处理项是否还有槽位。 */
export function activeQueueCount(records: CaptureShotRecord[]): number {
  return records.filter((item) => item.status !== 'saved').length;
}

export function canReserveSlot(
  records: CaptureShotRecord[],
  maxSlots: number = MAX_CAPTURE_QUEUE,
): boolean {
  return activeQueueCount(records) < maxSlots;
}

/**
 * 启动对账：
 * - `processing` 时进程中断：系统相册可能已写入，若文件还在则转为 `needsCheck`，禁止自动重写入产生重复照片；
 * - `queued` 且文件存在：保留待处理；
 * - 文件已缺失的未保存项：转为 `retryable` 并标明文件缺失。
 */
export function reconcileOnRestart(
  records: CaptureShotRecord[],
  existingPaths: ReadonlySet<string>,
): { next: CaptureShotRecord[]; cleanupPaths: string[] } {
  const next: CaptureShotRecord[] = [];
  const cleanupPaths: string[] = [];

  for (const record of records) {
    const hasFile = existingPaths.has(record.relativePath);
    if (record.status === 'saved') {
      if (hasFile) {
        cleanupPaths.push(record.relativePath);
      }
      continue;
    }
    if (!hasFile) {
      next.push({
        ...record,
        status: 'retryable',
        errorMessage: '暂存照片已丢失，无法继续保存',
      });
      continue;
    }
    if (record.status === 'processing') {
      next.push({
        ...record,
        status: 'needsCheck',
        errorMessage: '上次保存中断，相册中可能已存在，请确认后再重试',
      });
      continue;
    }
    next.push(record);
  }

  // 中断可能发生在文件已落盘、索引尚未提交之间。只接管本应用生成的照片。
  const indexed = new Set(records.map((item) => item.relativePath));
  for (const relativePath of existingPaths) {
    if (indexed.has(relativePath)) continue;
    const shotId = shotIdFromPath(relativePath);
    if (!shotId) continue;
    next.push({
      shotId,
      status: 'needsCheck',
      relativePath,
      createdAtMs: Number(/^shot-(\d{13})-/.exec(shotId)?.[1] ?? 0),
      originalOnly: true,
      aspectRatio: '3:4',
      targetAspect: 0,
      isLandscape: false,
      zoom: 1,
      cropFallback: false,
      errorMessage: '发现未登记的照片，请先核对相册。确认重试将保存原图',
    });
  }
  return { next, cleanupPaths };
}

/**
 * 有界串行保存队列控制器。
 * 原生拍照并把文件/任务落盘后即可调用 `enqueue` 并立即释放拍摄锁；后台按序裁剪、授权与写入。
 */
export class CaptureQueueController {
  private records: CaptureShotRecord[];
  private readonly deps: CaptureQueueDeps;
  private processing = false;
  private listeners = new Set<(records: CaptureShotRecord[]) => void>();

  constructor(deps: CaptureQueueDeps, initial: CaptureShotRecord[] = []) {
    this.deps = deps;
    this.records = [...initial];
  }

  snapshot(): CaptureShotRecord[] {
    return [...this.records];
  }

  subscribe(listener: (records: CaptureShotRecord[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  // 只串行化索引提交。裁剪、权限请求和写相册期间仍允许拍下一张。
  private commits: Promise<void> = Promise.resolve();

  private commit(
    change: (records: CaptureShotRecord[]) => CaptureShotRecord[],
  ): Promise<void> {
    const pending = this.commits.then(async () => {
      const next = change(this.records);
      if (next === this.records) return;
      await this.deps.persistQueue(next);
      this.records = next;
      this.emit();
    });
    this.commits = pending.catch(() => {});
    return pending;
  }

  enqueue(record: CaptureShotRecord): Promise<void> {
    return this.commit((records) => {
      if (!canReserveSlot(records)) throw new Error('正在保存，请稍候');
      if (records.some((item) => item.shotId === record.shotId)) {
        throw new Error('拍摄任务已存在');
      }
      return [...records, record];
    });
  }

  private async finish(target: CaptureShotRecord, patch: Partial<CaptureShotRecord>) {
    const replace = (records: CaptureShotRecord[], changes: Partial<CaptureShotRecord>) =>
      records.map((item) => item.shotId === target.shotId ? { ...item, ...changes } : item);
    try {
      await this.commit((records) => replace(records, patch));
    } catch {
      // 磁盘仍记录 processing。内存允许人工处理，重启也不会自动重写相册。
      this.records = replace(this.records, {
        status: 'needsCheck',
        errorMessage: '保存状态登记失败，请检查相册和存储空间后再操作',
      });
      this.emit();
      return;
    }
    if (patch.status === 'saved') {
      try {
        await this.deps.deleteFile(target.relativePath);
      } catch {
        // 已登记保存成功，重启对账再次清理。
      }
    }
  }

  async processNext(): Promise<boolean> {
    if (this.processing) return false;
    this.processing = true;
    try {
      const target = this.records.find((item) => item.status === 'queued');
      if (!target) return false;
      // 若用户已放弃，不能再启动写相册。先持久化 processing，再做外部操作。
      try {
        await this.commit((records) => records.map((item) =>
          item === target ? { ...item, status: 'processing', errorMessage: undefined } : item,
        ));
      } catch {
        this.records = this.records.map((item) => item === target
          ? { ...item, status: 'retryable', errorMessage: '无法登记保存任务，请检查存储空间后重试' }
          : item);
        this.emit();
        return true;
      }
      if (!this.records.some((item) => item.shotId === target.shotId && item.status === 'processing')) {
        return true;
      }

      let outputUri: string;
      let cropFallback = false;
      try {
        if (!(await this.deps.fileExists(target.relativePath))) {
          await this.finish(target, { status: 'retryable', errorMessage: '找不到待保存照片' });
          return true;
        }
        const permission = await this.deps.ensurePermission();
        if (!permission.granted) {
          await this.finish(target, {
            status: 'retryable',
            errorMessage: permission.needsSettings
              ? '相册权限已关闭，请到系统设置中开启后重试'
              : '没有相册权限，请重试授权后保存',
          });
          return true;
        }
        outputUri = this.deps.resolveUri(target.relativePath);
        if (!target.originalOnly) {
          try {
            outputUri = await this.deps.cropToAspect(outputUri, target.targetAspect);
          } catch {
            cropFallback = true;
          }
        }
      } catch {
        await this.finish(target, {
          status: 'retryable',
          errorMessage: '无法检查暂存照片或相册权限，请重试',
        });
        return true;
      }

      try {
        await this.deps.saveToLibrary(outputUri);
      } catch {
        await this.finish(target, {
          status: 'needsCheck',
          cropFallback,
          errorMessage: '相册保存结果未确认，请检查相册后决定是否重试',
        });
        return true;
      }
      await this.finish(target, { status: 'saved', cropFallback, errorMessage: undefined });
      return true;
    } finally {
      this.processing = false;
    }
  }

  async drain(): Promise<void> {
    while (await this.processNext()) {
      // 串行排空所有 queued 项。
    }
  }

  retry(shotId: string): Promise<void> {
    return this.commit((records) => records.map((item) =>
      item.shotId === shotId && (item.status === 'retryable' || item.status === 'needsCheck')
        ? { ...item, status: 'queued', errorMessage: undefined }
        : item,
    ));
  }

  async discard(shotId: string): Promise<void> {
    let path: string | undefined;
    await this.commit((records) => {
      const found = records.find((item) => item.shotId === shotId);
      if (!found || found.status === 'processing' || found.status === 'saved') return records;
      path = found.relativePath;
      return records.filter((item) => item !== found);
    });
    if (path) await this.deps.deleteFile(path);
  }
}
