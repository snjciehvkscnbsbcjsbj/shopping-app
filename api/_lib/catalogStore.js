// data/products.json 읽기·쓰기 (로컬 개발 서버 전용. 배포 환경은 파일을 쓸 수 없음)
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './cache.js';
import { upsertProduct } from '../../src/lib/productImport/toProduct.js';

export const CATALOG_PATH = path.join(ROOT, 'data', 'products.json');

export async function readCatalog() {
  return JSON.parse(await readFile(CATALOG_PATH, 'utf8'));
}

/** 상품 1개 추가/교체 후 저장. 기존 파일의 줄바꿈(CRLF/LF)을 유지 */
export async function saveProduct(product) {
  const rawText = await readFile(CATALOG_PATH, 'utf8');
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const { replaced, ...catalog } = upsertProduct(JSON.parse(rawText), product);
  const out = `${JSON.stringify(catalog, null, 2).replace(/\n/g, eol)}${eol}`;
  const tmp = `${CATALOG_PATH}.${process.pid}.tmp`;
  await writeFile(tmp, out);
  await rename(tmp, CATALOG_PATH);
  return { replaced, count: catalog.products.length };
}
