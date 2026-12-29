#!/usr/bin/env node
/**
 * 下载端侧模型到 app/assets/models/。权重不入库。
 * Windows: cd /d D:\frameline\app && npm run fetch-models
 */
import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'assets', 'models');

const MODELS = [
  {
    name: 'pose_landmarker_full.task',
    minBytes: 1_000_000,
    urls: [
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
    ],
  },
  {
    name: 'mobileclip_s0_vision.onnx',
    minBytes: 1_000_000,
    urls: ['https://huggingface.co/Xenova/mobileclip_s0/resolve/main/onnx/vision_model.onnx'],
  },
];

async function download(url, dest) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) {
    throw new Error(`下载失败 ${response.status} ${url}`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(dest));
}

async function ensureModel(model) {
  const dest = join(OUT_DIR, model.name);
  if (existsSync(dest) && statSync(dest).size >= model.minBytes) {
    console.log(`已存在 ${model.name}`);
    return;
  }
  let lastError = null;
  for (const url of model.urls) {
    try {
      console.log(`正在下载 ${model.name}`);
      await download(url, dest);
      if (statSync(dest).size >= model.minBytes) {
        console.log(`已保存 ${dest}`);
        return;
      }
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error(`无法下载 ${model.name}`);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const model of MODELS) {
  await ensureModel(model);
}
console.log('模型已就绪。权重文件不会提交到 Git。');
