#!/usr/bin/env node
/** 基础模型只在校验通过后替换本地副本，缓存与网络下载共用同一份清单。 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

const out = fileURLToPath(new URL('../assets/models/', import.meta.url));
const models = JSON.parse(await readFile(new URL('./android-models.json', import.meta.url), 'utf8'));

if (process.env.FRAMELINE_DIAGNOSTICS === '1') {
  models.push(...JSON.parse(await readFile(new URL('./android-diagnostics.json', import.meta.url), 'utf8')));
}

async function matches(path, expected) {
  const hash = createHash('sha256');
  try {
    for await (const block of createReadStream(path)) hash.update(block);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  return hash.digest('hex') === expected;
}

async function ensureModel({ name, urls, sha256 }) {
  const dest = join(out, name);
  if (await matches(dest, sha256)) {
    console.log(`模型缓存校验通过 ${name}`);
    return;
  }
  const tmp = dest + '.' + process.pid + '.part';
  for (const url of urls) {
    try {
      console.log(`正在下载 ${name}`);
      const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      await pipeline(response.body, createWriteStream(tmp));
      if (!(await matches(tmp, sha256))) throw new Error('SHA-256 不匹配');
      await rename(tmp, dest);
      return;
    } catch (error) {
      console.warn(`${name} 下载失败 ${error.message}`);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  throw new Error(`没有可用的 ${name}，请检查网络或手动放入已验证的权重`);
}

await mkdir(out, { recursive: true });
if (process.argv.includes('--ios')) {
  const scene = models.find(m => m.task === 'scene');
  await ensureModel(scene);
  const dir = fileURLToPath(new URL('../modules/frameline-vision/ios/Resources/', import.meta.url));
  await mkdir(dir, { recursive: true });
  const target = join(dir, scene.name);
  await copyFile(join(out, scene.name), target);
  if (!await matches(target, scene.sha256)) throw new Error('iOS 场景模型复制失败');
  await rm(join(dir, 'mobileclip_s0_vision.onnx'), { force: true });
} else {
  for (const model of models) await ensureModel(model);
}
