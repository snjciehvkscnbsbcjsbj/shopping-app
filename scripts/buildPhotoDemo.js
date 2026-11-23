#!/usr/bin/env node
/**
 * 사진 검색 '예시 모드' 자료 만들기 → public/demo/
 *  1) 데이터셋 상품 이미지(얼굴이 보이지 않는 제품 컷·하의·신발)로 코디 사진 3장을 합성
 *  2) (--analyze) 노트북의 AI로 실제 분석을 한 번 돌려 결과 JSON을 저장 → 배포판은 이 JSON을 보여 줌
 *
 *   node scripts/buildPhotoDemo.js            # 이미지 + index.json (AI 결과 JSON이 없으면 규칙으로 만든 자리표시)
 *   node scripts/buildPhotoDemo.js --analyze  # 이미지 + AI 분석(OpenRouter, 캐시 사용)
 *
 * 실제 인물 사진은 쓰지 않음. .env 키 값은 출력하지 않음.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PHOTO_PROMPT, normalizeAnalysis } from '../src/lib/photo/photoAnalysis.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'demo');
const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const catalog = JSON.parse(readFileSync(path.join(ROOT, 'public', 'catalog.json'), 'utf8')).products;
const byDataset = new Map(catalog.map((p) => [p.datasetId, p]));

// 얼굴이 나오지 않는 상의(제품 단독 컷)만 골랐음
export const DEMOS = [
  { id: 'demo-1', title: '블랙 후드 + 청바지', bg: '#e9e4dc', items: [15599, 9177, 21175] },
  { id: 'demo-2', title: '셔츠 + 슬랙스 + 구두', bg: '#e4e7ea', items: [12360, 12288, 7254] },
  { id: 'demo-3', title: '네이비 티 + 데님', bg: '#efe7e9', items: [9985, 7188, 5904] },
];

const W = 900;
const H = 1200;
// 플랫레이 배치: 상의(위 왼쪽, 크게) · 하의(오른쪽) · 신발(아래 왼쪽)
const LAYOUT = [
  { left: 40, top: 60, w: 520, h: 600, rot: -4 },
  { left: 470, top: 300, w: 400, h: 820, rot: 3 },
  { left: 70, top: 760, w: 380, h: 340, rot: -8 },
];

async function piece(file, { w, h, rot }) {
  // 흰 배경을 투명하게: 밝기가 높은 픽셀의 알파를 0으로
  const { data, info } = await sharp(file).resize(w, h, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const m = Math.min(data[i], data[i + 1], data[i + 2]);
    if (m > 242) data[i + 3] = 0;
    else if (m > 225) data[i + 3] = Math.round(((242 - m) / 17) * 255);
  }
  return sharp(data, { raw: info }).rotate(rot, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
}

async function compose(demo) {
  const layers = [];
  for (let i = 0; i < demo.items.length; i++) {
    const p = byDataset.get(demo.items[i]);
    if (!p) throw new Error(`데이터셋 상품 ${demo.items[i]}이 catalog.json에 없습니다.`);
    const buf = await piece(path.join(ROOT, 'public', p.image), LAYOUT[i]);
    const meta = await sharp(buf).metadata();
    const L = LAYOUT[i];
    layers.push({ input: buf, left: Math.max(0, Math.min(W - meta.width, L.left)), top: Math.max(0, Math.min(H - meta.height, L.top)) });
  }
  const file = path.join(OUT, `${demo.id}.jpg`);
  await sharp({ create: { width: W, height: H, channels: 3, background: demo.bg } }).composite(layers).jpeg({ quality: 84 }).toFile(file);
  return file;
}

/** AI 없이 만든 자리표시 결과(상품 정보 그대로). --analyze 로 실제 AI 결과로 바꿈 */
function placeholderResult(demo) {
  const items = demo.items.map((id) => {
    const p = byDataset.get(id);
    return { category: p.category, articleType: p.articleType, color: p.baseColour, pattern: 'solid', fit: p.fitType ?? 'unknown', style: p.styleTags?.[0] ?? '', logoText: '', brand: '', brandConfidence: 'low' };
  });
  return { ...normalizeAnalysis({ items }), provider: 'none', model: 'catalog-metadata', note: 'AI 분석 전 자리표시' };
}

async function analyze(file) {
  const { askJsonCached } = await import('../api/_lib/aiClient.js');
  const base64 = readFileSync(file).toString('base64');
  // 예시 만들기도 OpenRouter만(Gemini 동의 절차 없이 Gemini로 보내지 않음)
  const r = await askJsonCached('photo', `v2|${base64}`, { prompt: PHOTO_PROMPT, image: { base64, mime: 'image/jpeg' } }, { allowGemini: false });
  return { ...normalizeAnalysis(r.json), provider: r.provider, model: r.model };
}

async function main() {
  const doAnalyze = process.argv.includes('--analyze');
  mkdirSync(OUT, { recursive: true });
  const index = [];
  for (const demo of DEMOS) {
    const file = await compose(demo);
    const jsonFile = path.join(OUT, `${demo.id}.json`);
    let result;
    if (doAnalyze) {
      try {
        result = await analyze(file);
        console.log(`${demo.id}: AI 분석 ${result.items.length}개 (${result.model})`);
      } catch (e) {
        console.error(`${demo.id}: AI 분석 실패 — ${e.message}`);
      }
    }
    if (!result && !existsSync(jsonFile)) result = placeholderResult(demo);
    if (result) writeFileSync(jsonFile, `${JSON.stringify({ id: demo.id, title: demo.title, analyzedAt: new Date().toISOString(), ...result }, null, 2)}\n`);
    index.push({ id: demo.id, title: demo.title, image: `/demo/${demo.id}.jpg`, result: `/demo/${demo.id}.json` });
  }
  writeFileSync(path.join(OUT, 'index.json'), `${JSON.stringify({ note: '데이터셋 상품 이미지로 합성한 예시 사진과 미리 계산한 분석 결과', demos: index }, null, 2)}\n`);
  console.log('public/demo/ 저장 완료');
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
