/**
 * 本地存储层入口。
 * SQLite 保存模板元数据与 512d Float32 场景向量。
 */
export type { TemplateSpec } from '../types';

export const STORAGE_MODULE = 'storage' as const;
