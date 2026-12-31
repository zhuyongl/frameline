import { Directory, File, Paths } from 'expo-file-system';

import { cropPhotoToAspect } from './crop';
import { ensureLibraryPermission } from './libraryPermission';
import {
  getPhotoLibraryPermission,
  requestPhotoLibraryPermission,
  savePhotoToLibrary,
  toFileUri,
} from './media';
import {
  CaptureQueueController,
  parseQueueIndex,
  reconcileOnRestart,
  type CaptureShotRecord,
} from './captureQueueCore';

const QUEUE_DIRNAME = 'frameline-capture-queue';
const SHOTS_SUBDIR = 'shots';
const INDEX_FILENAME = 'queue.json';

function queueDirectory(): Directory {
  return new Directory(Paths.document, QUEUE_DIRNAME);
}

function shotsDirectory(): Directory {
  return new Directory(queueDirectory(), SHOTS_SUBDIR);
}

function ensureQueueDirectories(): void {
  const qDir = queueDirectory();
  const sDir = shotsDirectory();
  if (!qDir.exists) {
    qDir.create({ intermediates: true, idempotent: true });
  }
  if (!sDir.exists) {
    sDir.create({ intermediates: true, idempotent: true });
  }
}

function fileForRelative(relativePath: string): File {
  const parts = relativePath.split('/').filter(Boolean);
  return new File(queueDirectory(), ...parts);
}

export function resolveQueuedShotUri(relativePath: string): string {
  return fileForRelative(relativePath).uri;
}

const BACKUP_FILENAME = 'queue.backup.json';

async function readStoredRecords(): Promise<CaptureShotRecord[]> {
  for (const name of [INDEX_FILENAME, BACKUP_FILENAME]) {
    const file = new File(queueDirectory(), name);
    if (!file.exists) continue;
    // 读取异常和索引损坏分开处理，避免一时读不到就把索引覆盖为空。
    const records = parseQueueIndex(await file.text());
    if (records) {
      return name === INDEX_FILENAME ? records : records.map((item) =>
        item.status === 'queued'
          ? { ...item, status: 'needsCheck', errorMessage: '从备份恢复，请先核对相册' }
          : item,
      );
    }
  }
  // 两份索引都不存在或损坏，仍由对账逻辑逐张找回原图。
  return [];
}

async function writeStoredRecords(records: CaptureShotRecord[]): Promise<void> {
  ensureQueueDirectories();
  const dir = queueDirectory();
  const index = new File(dir, INDEX_FILENAME);
  const backup = new File(dir, BACKUP_FILENAME);
  const temp = new File(dir, 'queue.tmp');
  const payload = JSON.stringify(records);
  temp.create({ overwrite: true });
  await temp.write(payload);
  if ((await temp.text()) !== payload) throw new Error('保存索引写入不完整');
  // 在同一个目录内重命名提交，保留上次有效版本。切换中断时仍可读备份。
  if (index.exists) {
    if (parseQueueIndex(await index.text())) {
      if (backup.exists) backup.delete();
      index.rename(BACKUP_FILENAME);
    } else {
      index.delete();
    }
  }
  temp.rename(INDEX_FILENAME);
}

function listExistingShotPaths(): Set<string> {
  ensureQueueDirectories();
  const paths = new Set<string>();
  const entries = shotsDirectory().list();
  for (const entry of entries) {
    if (!(entry instanceof File)) continue;
    // 复制完成但还没来得及改名时，只接管与源文件大小一致的副本。
    const partial = /^([a-zA-Z0-9_-]+\.jpg)\.(\d+)\.part$/.exec(entry.name);
    if (partial) {
      const finalName = partial[1]!;
      if (entry.size !== Number(partial[2]) || !entry.size) {
        // 大小已知且不完整的拷贝无法用于恢复。
        try {
          entry.delete();
        } catch {
          // 清理失败不阻塞其他照片。
        }
        continue;
      }
      if (!new File(shotsDirectory(), finalName).exists) entry.rename(finalName);
    }
    if ((entry.size ?? 0) > 0) {
      paths.add(`${SHOTS_SUBDIR}/${entry.name}`);
    }
  }
  return paths;
}

/**
 * 在释放拍摄互斥锁前先把相机输出拷贝进受控持久目录并校验可读。
 * 失败时不返回成功，由调用方立刻报错并保留暂存现场。
 */
export async function stageCapturedPhoto(
  shotId: string,
  sourcePath: string,
): Promise<string> {
  ensureQueueDirectories();
  const relativePath = `${SHOTS_SUBDIR}/${shotId}.jpg`;
  const source = new File(toFileUri(sourcePath));
  if (!source.exists) {
    throw new Error('拍摄输出文件不存在，请重试');
  }
  const dest = fileForRelative(relativePath);
  if (dest.exists) throw new Error('暂存文件已存在');
  const expectedSize = source.size;
  if (!expectedSize) throw new Error('拍摄输出文件为空，请重试');
  const staging = fileForRelative(relativePath + '.' + expectedSize + '.part');
  try {
    await source.copy(staging, { overwrite: true });
    if (!staging.exists || staging.size !== expectedSize) {
      throw new Error('暂存拍摄照片失败，请检查存储空间');
    }
  } catch (error) {
    if (staging.exists && staging.size !== expectedSize) staging.delete();
    throw error;
  }
  staging.rename(shotId + '.jpg');
  return relativePath;
}

// 同一进程的相机页复挂时复用队列，避免重复对账正在复制或写入相册的照片。
let currentQueue: Promise<CaptureQueueController> | undefined;

export function getCaptureQueueController(): Promise<CaptureQueueController> {
  currentQueue ??= createCaptureQueueController().catch((error) => {
    currentQueue = undefined;
    throw error;
  });
  return currentQueue;
}

async function createCaptureQueueController(): Promise<CaptureQueueController> {
  ensureQueueDirectories();
  const stored = await readStoredRecords();
  const existing = listExistingShotPaths();
  const { next, cleanupPaths } = reconcileOnRestart(stored, existing);

  for (const rel of cleanupPaths) {
    try {
      const f = fileForRelative(rel);
      if (f.exists) {
        f.delete();
      }
    } catch {
      // 忽略清理异常。
    }
  }
  if (JSON.stringify(next) !== JSON.stringify(stored)) {
    // 即使磁盘已满也允许打开待核对列表，后续操作仍须提交成功才生效。
    await writeStoredRecords(next).catch(() => {});
  }

  return new CaptureQueueController(
    {
      persistQueue: writeStoredRecords,
      resolveUri: (relativePath) => fileForRelative(relativePath).uri,
      fileExists: async (relativePath) => {
        const f = fileForRelative(relativePath);
        return f.exists && (f.size ?? 0) > 0;
      },
      deleteFile: async (relativePath) => {
        const f = fileForRelative(relativePath);
        if (f.exists) {
          f.delete();
        }
      },
      cropToAspect: cropPhotoToAspect,
      ensurePermission: () =>
        ensureLibraryPermission(getPhotoLibraryPermission, requestPhotoLibraryPermission),
      saveToLibrary: savePhotoToLibrary,
    },
    next,
  );
}
