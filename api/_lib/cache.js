// .cache/ 아래 JSON 캐시 (git에 올리지 않음). 실측표 AI 읽기 결과 재사용용.
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CACHE_DIR = path.join(ROOT, '.cache');

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export async function readCache(group, key) {
  try {
    return JSON.parse(await readFile(path.join(CACHE_DIR, group, `${key}.json`), 'utf8'));
  } catch {
    return null;
  }
}

export async function writeCache(group, key, value) {
  const dir = path.join(CACHE_DIR, group);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${key}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2));
  await rename(tmp, file);
}
