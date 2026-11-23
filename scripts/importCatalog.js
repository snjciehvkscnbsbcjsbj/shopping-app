#!/usr/bin/env node
/**
 * 공개 데이터셋에서 메인 화면용 상품을 가져옴. 원본: Fashion Product Images (Myntra, MIT License, Kaggle)
 *   - 상품 정보: Hugging Face "ashraq/fashion-product-images-small" (articleType·색상·계절·용도·상품명)
 *   - 이미지:   Hugging Face "ceyda/fashion-products-small" (같은 원본을 긴 변 최대 512px로 줄인 버전, id로 연결)
 *
 *   npm run import:catalog                # 받기(처음 한 번) → 샘플링 → public/catalog.json + public/catalog/{id}.jpg
 *   npm run import:catalog -- --inspect   # 실제 컬럼·값 분포만 출력하고 끝
 *
 * - parquet 원본은 .cache/dataset/, .cache/dataset-hd/에 받아 두고 재사용(git에 안 올라감, 합계 약 870MB)
 * - 남성·여성, 상의 ~200 / 하의 ~120 / 신발 ~100, 속옷·액세서리·화장품·전통 의상·아동복 제외
 * - 고정 시드 층화 샘플링이라 다시 실행해도 같은 결과. 고해상도 이미지가 없는 id는 같은 종류·성별의 다음 후보로 바꿈
 * - 이미지는 긴 변 512px, JPEG 품질 80. 합계가 60MB를 넘으면 public/을 건드리지 않고 멈춤
 * - 가격은 '예시 가격', 실측은 '표준 실측(추정)' (src/lib/datasetCatalog/convert.js)
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asyncBufferFromFile, parquetMetadataAsync, parquetSchema, parquetRead } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import sharp from 'sharp';
import {
  isWantedRow,
  stratifiedSample,
  datasetRowToProduct,
  buildPrefixCounter,
  GROUP_TARGETS,
  DATASET_SOURCE_LABEL,
} from '../src/lib/datasetCatalog/convert.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATASET = 'ashraq/fashion-product-images-small';
const HD_DATASET = 'ceyda/fashion-products-small';
const CACHE = path.join(ROOT, '.cache', 'dataset');
const HD_CACHE = path.join(ROOT, '.cache', 'dataset-hd');
const STAGE = path.join(ROOT, '.cache', 'catalog-images');
const IMG_DIR = path.join(ROOT, 'public', 'catalog');
// 앱이 fetch로 불러옴(JS 번들에 넣지 않음)
const OUT = path.join(ROOT, 'public', 'catalog.json');
const META_COLUMNS = ['id', 'gender', 'masterCategory', 'subCategory', 'articleType', 'baseColour', 'season', 'year', 'usage', 'productDisplayName'];
const HD_COLUMNS = ['id', 'image'];
const IMAGE_MAX_SIDE = 512;
const JPEG_QUALITY = 80;
const SIZE_LIMIT_BYTES = 60 * 1024 * 1024;

const inspect = process.argv.includes('--inspect');
const fail = (msg) => {
  console.error(`\n중단: ${msg}`);
  process.exit(1);
};
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)}MB`;

/** 데이터셋 parquet 파일 목록(HF API) → 없으면 받기 */
async function ensureFiles(DATASET, CACHE) {
  mkdirSync(CACHE, { recursive: true });
  const cached = readdirSync(CACHE).filter((f) => f.endsWith('.parquet'));
  let names;
  try {
    const res = await fetch(`https://huggingface.co/api/datasets/${DATASET}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HF API 응답 ${res.status}`);
    const info = await res.json();
    names = info.siblings.map((s) => s.rfilename).filter((f) => /^data\/.*\.parquet$/.test(f));
    if (!names.length) throw new Error('데이터셋에 parquet 파일이 없음');
  } catch (e) {
    if (cached.length) {
      console.log(`(HF API 확인 실패: ${e.message} — 받아 둔 파일 ${cached.length}개 사용)`);
      return cached.map((f) => path.join(CACHE, f));
    }
    fail(`${DATASET} 정보를 받지 못했습니다 (${e.message}). 인터넷 연결이나 Hugging Face 접속을 확인해 주세요.`);
  }
  const files = [];
  for (const name of names) {
    const local = path.join(CACHE, path.basename(name));
    if (!existsSync(local) || statSync(local).size === 0) {
      console.log(`받는 중: ${name}`);
      try {
        const res = await fetch(`https://huggingface.co/datasets/${DATASET}/resolve/main/${name}`, { signal: AbortSignal.timeout(900_000) });
        if (!res.ok) throw new Error(`응답 ${res.status}`);
        await writeFile(local, Buffer.from(await res.arrayBuffer()));
      } catch (e) {
        fail(`${name} 다운로드 실패 (${e.message}).`);
      }
    }
    files.push(local);
  }
  return files;
}

/** parquet 한 파일의 컬럼만 읽기 (행 번호 포함) */
// utf8: false면 바이너리 칸(이미지)을 글자로 바꾸지 않고 바이트 그대로 받음 (글자로 바꾸면 JPEG가 깨짐)
async function readColumns(file, columns, { rowStart, rowEnd, utf8 = true } = {}) {
  let rows;
  await parquetRead({ file, columns, compressors, utf8, rowFormat: 'object', rowStart, rowEnd, onComplete: (r) => (rows = r) });
  return rows;
}

const counts = (rows, key) => {
  const m = {};
  for (const r of rows) m[r[key]] = (m[r[key]] ?? 0) + 1;
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
};
const fmt = (entries) => entries.map(([k, v]) => `${k} ${v}`).join(', ');

/** parquet 파일들을 열고 컬럼을 확인한 뒤 columns만 읽음. 행마다 _file(파일 번호)·_row(파일 안 행 번호) 붙임 */
async function openDataset(paths, columns, label) {
  const sources = [];
  const rows = [];
  for (const [fi, p] of paths.entries()) {
    const file = await asyncBufferFromFile(p);
    const md = await parquetMetadataAsync(file);
    const names = parquetSchema(md).children.map((c) => c.element.name);
    console.log(`[${label}] ${path.basename(p)}: ${Number(md.num_rows)}행, 컬럼 [${names.join(', ')}]`);
    const missing = columns.filter((c) => !names.includes(c));
    if (missing.length) fail(`${label}에 예상한 컬럼이 없습니다: ${missing.join(', ')}. 데이터셋 구성이 바뀌었는지 확인이 필요합니다.`);
    const read = await readColumns(file, columns.filter((c) => c !== 'image'));
    read.forEach((r, i) => rows.push({ ...r, _file: fi, _row: i }));
    sources.push({ file, md });
  }
  return { sources, rows };
}

/** 고른 줄을 row group별로 묶어, 묶음마다 이미지 칸을 한 번만 읽음 */
async function forEachImage(dataset, picked, fn) {
  const byGroup = new Map();
  for (const r of picked) {
    const { md } = dataset.sources[r._file];
    let start = 0;
    let g = 0;
    for (; g < md.row_groups.length; g++) {
      const n = Number(md.row_groups[g].num_rows);
      if (r._row < start + n) break;
      start += n;
    }
    const key = `${r._file}:${g}`;
    if (!byGroup.has(key)) byGroup.set(key, { fi: r._file, start, end: start + Number(md.row_groups[g].num_rows), rows: [] });
    byGroup.get(key).rows.push(r);
  }
  for (const grp of byGroup.values()) {
    // utf8: false — 이미지 바이트를 글자로 바꾸지 않음
    const rows = await readColumns(dataset.sources[grp.fi].file, ['id', 'image'], { rowStart: grp.start, rowEnd: grp.end, utf8: false });
    for (const r of grp.rows) {
      const img = rows[r._row - grp.start];
      if (String(img?.id) !== String(r.id)) fail(`이미지 행이 맞지 않습니다 (id ${r.id}).`);
      await fn(r, img.image?.bytes);
    }
  }
}

const meta = await openDataset(await ensureFiles(DATASET, CACHE), META_COLUMNS, '상품 정보');
const all = meta.rows.map((r) => ({ ...r, id: Number(r.id), year: r.year == null ? null : Number(r.year) }));
console.log(`전체 ${all.length}행`);

if (inspect) {
  const sel = all.filter((r) => ['Men', 'Women'].includes(r.gender));
  console.log('gender:', fmt(counts(all, 'gender')));
  console.log('masterCategory:', fmt(counts(all, 'masterCategory')));
  for (const sub of ['Topwear', 'Bottomwear', 'Shoes', 'Sandal', 'Flip Flops', 'Innerwear']) {
    console.log(`${sub} articleType (Men/Women):`, fmt(counts(sel.filter((r) => r.subCategory === sub), 'articleType')));
  }
  console.log('baseColour:', fmt(counts(sel, 'baseColour')));
  console.log('usage:', fmt(counts(sel, 'usage')));
  console.log('season:', fmt(counts(sel, 'season')));
  console.log('예시:', JSON.stringify(sel.slice(0, 3).map(({ _file, _row, ...r }) => r)));
  process.exit(0);
}

// 1) 고해상도 이미지 데이터셋: id → 위치
const hd = await openDataset(await ensureFiles(HD_DATASET, HD_CACHE), HD_COLUMNS, '이미지');
const hdById = new Map(hd.rows.map((r) => [String(r.id), r]));
console.log(`고해상도 이미지 ${hdById.size}개`);

// 2) 고르기. 고해상도 이미지가 없는 줄은 같은 종류×성별 칸의 다음 후보로 바꿔 개수 유지
const wanted = all.filter(isWantedRow);
const hasHd = (r) => hdById.has(String(r.id));
const original = stratifiedSample(wanted, { targets: GROUP_TARGETS });
const picked = stratifiedSample(wanted, { targets: GROUP_TARGETS, accept: hasHd });
const pickedIds = new Set(picked.map((r) => r.id));
const dropped = original.filter((r) => !pickedIds.has(r.id));
const originalIds = new Set(original.map((r) => r.id));
const added = picked.filter((r) => !originalIds.has(r.id));
if (dropped.length) {
  console.log(`고해상도 이미지가 없어 바꾼 상품 ${dropped.length}개 (같은 종류·성별 다음 후보):`);
  for (const d of dropped) {
    const a = added.find((x) => x.articleType === d.articleType && x.gender === d.gender && !x._shown);
    if (a) a._shown = true;
    console.log(`  ${d.id} ${d.articleType}/${d.gender} → ${a ? a.id : '(대체 없음)'}`);
  }
}
const prefixCount = buildPrefixCounter(all.map((r) => r.productDisplayName));

// 3) 이미지: 긴 변 512px·JPEG 품질 80으로 임시 폴더에 만들고, 용량을 확인한 뒤에만 public/catalog/로 옮김
rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
const saved = new Set();
let done = 0;
await forEachImage(
  hd,
  picked.map((r) => ({ ...hdById.get(String(r.id)), id: r.id })),
  async (r, bytes) => {
    if (!(bytes instanceof Uint8Array) || !bytes.length) return;
    const out = await sharp(Buffer.from(bytes))
      .rotate()
      .resize({ width: IMAGE_MAX_SIDE, height: IMAGE_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
      .toBuffer();
    writeFileSync(path.join(STAGE, `${r.id}.jpg`), out);
    saved.add(r.id);
    if (++done % 20 === 0 || done === picked.length) process.stdout.write(`\r이미지 변환 ${done}/${picked.length}`);
  },
);
process.stdout.write('\n');
const stagedBytes = readdirSync(STAGE).reduce((s, f) => s + statSync(path.join(STAGE, f)).size, 0);
if (stagedBytes > SIZE_LIMIT_BYTES) {
  fail(`이미지 전체 용량이 ${mb(stagedBytes)}로 60MB를 넘습니다. public/catalog/는 바꾸지 않았습니다 (임시 결과: .cache/catalog-images/).`);
}
mkdirSync(IMG_DIR, { recursive: true });
for (const f of readdirSync(IMG_DIR)) if (f.endsWith('.jpg')) unlinkSync(path.join(IMG_DIR, f));
for (const f of readdirSync(STAGE)) copyFileSync(path.join(STAGE, f), path.join(IMG_DIR, f));

// 4) 상품 변환 (이미지가 없는 줄은 뺌)
const products = picked
  .filter((r) => saved.has(r.id))
  .map((r) => datasetRowToProduct(r, { prefixCount }))
  .sort((a, b) => ['top', 'outer', 'bottom', 'shoes'].indexOf(a.category) - ['top', 'outer', 'bottom', 'shoes'].indexOf(b.category) || a.datasetId - b.datasetId);

// 다시 실행해 상품이 그대로면 updatedAt도 그대로 둠(같은 결과 = 같은 파일)
let updatedAt = new Date().toISOString();
if (existsSync(OUT)) {
  try {
    const prev = JSON.parse(readFileSync(OUT, 'utf8'));
    if (JSON.stringify(prev.products) === JSON.stringify(products)) updatedAt = prev.updatedAt;
  } catch {
    /* 깨진 파일이면 새로 씀 */
  }
}
const catalog = {
  $schema: '../data/products.schema.json',
  version: 1,
  updatedAt,
  attribution: DATASET_SOURCE_LABEL,
  dataset: `https://huggingface.co/datasets/${DATASET}`,
  imageDataset: `https://huggingface.co/datasets/${HD_DATASET}`,
  products,
};
writeFileSync(OUT, `${JSON.stringify(catalog, null, 2)}\n`);

// 5) 확인 출력
const group = (p) => (p.category === 'outer' ? 'top' : p.category);
const GROUP_KO = { top: '상의(아우터 포함)', bottom: '하의', shoes: '신발' };
const GENDER_KO = { male: '남성', female: '여성' };
console.log(`\npublic/catalog.json: 상품 ${products.length}개`);
for (const g of Object.keys(GROUP_TARGETS)) {
  const list = products.filter((p) => group(p) === g);
  console.log(`  ${GROUP_KO[g]} ${list.length}개 — ${fmt(counts(list.map((p) => ({ g: GENDER_KO[p.gender] })), 'g'))}`);
  console.log(`    종류: ${fmt(counts(list, 'articleType'))}`);
}
console.log(`  성별 합계: ${fmt(counts(products.map((p) => ({ g: GENDER_KO[p.gender] })), 'g'))}`);

const missingImages = products.filter((p) => !existsSync(path.join(ROOT, 'public', p.image)));
const skipped = picked.length - products.length;
const files = readdirSync(IMG_DIR).filter((f) => f.endsWith('.jpg'));
const total = files.reduce((s, f) => s + statSync(path.join(IMG_DIR, f)).size, 0);
const dims = await Promise.all(files.map((f) => sharp(path.join(IMG_DIR, f)).metadata()));
const longest = Math.max(...dims.map((d) => Math.max(d.width, d.height)));
console.log(`\n이미지: public/catalog/ ${files.length}개, 합계 ${mb(total)} (한 장 평균 ${(total / files.length / 1024).toFixed(1)}KB, 긴 변 최대 ${longest}px, JPEG 품질 ${JPEG_QUALITY})`);
console.log(`이미지 누락: ${missingImages.length}개${skipped ? ` (이미지가 없어 뺀 줄 ${skipped}개)` : ''}`);
if (missingImages.length || products.length !== picked.length) process.exit(1);
