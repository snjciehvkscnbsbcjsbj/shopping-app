#!/usr/bin/env node
/**
 * 시연 노트북용: AI 코디 추천과 사진 분석을 미리 한 번 돌려 .cache/ 를 채움 → 시연 중에는 캐시에서 바로 응답.
 *
 *   npm run warm:demo            # 실제 호출(무료 한도 보호: AI 호출 최대 15회)
 *   npm run warm:demo -- --dry   # 무엇을 부를지만 보여 줌(호출 없음)
 *
 * - 코디 추천: 체험 계정(demo) 체형으로, 시연에서 여는 상품들의 상세 화면과 똑같은 요청(같은 캐시 키)을 만듦.
 * - 사진 분석: docs/demo/upload-*.jpg(데이터셋 상품 이미지로 합성한 사진, 실제 인물 없음)를 OpenRouter로 분석.
 *   화면에서 이 파일을 그대로 올리면(작고 메타데이터 없는 JPEG는 다시 압축하지 않음) 캐시에서 바로 결과가 나옴.
 *   사진은 OpenRouter만(Gemini는 화면에서 사용자 동의 후에만).
 * 키 값은 출력하지 않음.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { mergeCatalogs } from '../src/lib/catalog.js';
import { fitBadges } from '../src/lib/shop/shopFit.js';
import { bodyFromProfileWith, profileSummaryWith } from '../src/lib/shop/profile.js';
import { DEMO_PROFILE } from '../src/lib/shop/userData.js';
import { ruleRecommendations, describeForAi, companionSlots } from '../src/lib/outfit/outfitRules.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
process.chdir(ROOT); // 캐시(.cache/)는 저장소 기준

/** AI 호출 상한(OpenRouter 무료 하루 50회 중 시연용으로 쓰는 몫) */
export const MAX_CALLS = 15;
const AI_POOL = 8; // OutfitRecs.jsx와 같음

/** 시연 순서(docs/DEMO.md)에서 여는 상품: 코디 추천이 나오는 상의·하의 */
export const DEMO_OUTFIT_PRODUCTS = ['dataset-9289', 'dataset-11292', 'dataset-15599', 'dataset-12360', 'dataset-31668', 'sample-top-002'];
/** 시연용 업로드 사진: [만들 파일, 원본 예시 사진] */
export const UPLOAD_SAMPLES = [
  ['docs/demo/upload-1.jpg', 'public/demo/demo-2.jpg'],
  ['docs/demo/upload-2.jpg', 'public/demo/demo-3.jpg'],
];

const readJson = (p) => JSON.parse(readFileSync(path.join(ROOT, p), 'utf8'));

function fakeRes() {
  return {
    code: 200,
    body: null,
    status(c) {
      this.code = c;
      return this;
    },
    json(o) {
      this.body = o;
      return this;
    },
  };
}

/** 호출 비용(실제 제공자 요청 수, 보수적으로): 캐시 0, OpenRouter 성공 1, Gemini 성공 3(OpenRouter 실패 + 재시도 포함), 실패 3 */
const costOf = (r) => (r.code === 200 ? (r.body?.cached ? 0 : r.body?.provider === 'openrouter' ? 1 : 3) : 3);

async function main() {
  const dry = process.argv.includes('--dry');
  const axesData = readJson('data/bodyAxes.json');
  const products = mergeCatalogs(readJson('data/products.json'), readJson('public/catalog.json')).products;
  const byId = new Map(products.map((p) => [p.id, p]));
  const body = bodyFromProfileWith(axesData, DEMO_PROFILE);
  const badges = fitBadges(body, products);
  const bodySummary = profileSummaryWith(axesData, DEMO_PROFILE);

  const jobs = [];
  for (const id of DEMO_OUTFIT_PRODUCTS) {
    const product = byId.get(id);
    if (!product || !companionSlots(product)) {
      console.log(`- 건너뜀: ${id} (상품이 없거나 코디 추천 대상이 아님)`);
      continue;
    }
    const pool = ruleRecommendations(product, products, { badges, count: AI_POOL });
    if (pool.length < 2) {
      console.log(`- 건너뜀: ${id} (후보 세트 ${pool.length}개)`);
      continue;
    }
    const payload = { base: describeForAi(product), sets: pool.map((s) => ({ id: s.id, items: Object.values(s.items).map(describeForAi) })), body: bodySummary };
    jobs.push({ kind: 'outfit', label: `코디 추천 ${id}`, payload: JSON.parse(JSON.stringify(payload)) });
  }
  mkdirSync(path.join(ROOT, 'docs', 'demo'), { recursive: true });
  for (const [out, src] of UPLOAD_SAMPLES) {
    const file = path.join(ROOT, out);
    if (!existsSync(file)) {
      // 긴 변 1024px 이하 JPEG, 메타데이터 없음(sharp 기본) → 화면에서 다시 압축하지 않고 그대로 보냄
      await sharp(path.join(ROOT, src)).resize(768, 1024, { fit: 'inside' }).jpeg({ quality: 85 }).toFile(file);
      console.log(`- 만듦: ${out}`);
    }
    const base64 = readFileSync(file).toString('base64');
    jobs.push({ kind: 'photo', label: `사진 분석 ${out}`, payload: { imageBase64: base64, mime: 'image/jpeg', allowGemini: false } });
  }

  console.log(`체험 계정 체형: ${bodySummary}`);
  console.log(`할 일 ${jobs.length}개 (AI 호출 상한 ${MAX_CALLS}회, 이미 캐시에 있으면 0회)`);
  if (dry) {
    for (const j of jobs) console.log(`  · ${j.label}`);
    return;
  }
  const { hasAiKey } = await import('../api/_lib/deploy.js');
  if (!hasAiKey()) {
    console.log('AI 키가 없어(.env) 미리 돌릴 수 없어요. 시연은 규칙 기반 결과·예시 사진으로 돌아가요.');
    return;
  }
  const handlers = {
    outfit: (await import('../api/outfit/recommend.js')).default,
    photo: (await import('../api/photo/analyze.js')).default,
  };
  let used = 0;
  let ok = 0;
  for (const j of jobs) {
    if (used + 3 > MAX_CALLS) {
      console.log(`  · 멈춤: 호출 상한(${MAX_CALLS}회)에 가까워 남은 ${jobs.length - jobs.indexOf(j)}개는 건너뜀`);
      break;
    }
    const res = fakeRes();
    const t0 = Date.now();
    await handlers[j.kind]({ method: 'POST', body: j.payload }, res);
    const cost = costOf(res);
    used += cost;
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (res.code === 200) {
      ok++;
      const what = j.kind === 'outfit' ? `순위 ${res.body.ranking?.length ?? 0}개` : `아이템 ${res.body.items?.length ?? 0}개`;
      console.log(`  ✓ ${j.label}: ${what}, ${res.body.cached ? '이미 캐시' : `${res.body.provider} ${secs}s`}`);
    } else {
      // 오류 메시지에는 키가 들어가지 않음(aiClient가 지움)
      console.log(`  ✗ ${j.label}: ${res.code} ${res.body?.error ?? ''}`);
    }
  }
  console.log(`완료 ${ok}/${jobs.length} · 이번에 쓴 AI 호출(추정) ${used}회`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
