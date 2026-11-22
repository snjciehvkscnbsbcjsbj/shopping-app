#!/usr/bin/env node
/**
 * 저장된 상의 중 '실측표가 이미지라 AI 필요'인데 아직 실측이 없는 상품을 비전 AI로 한꺼번에 읽음.
 * (상품 등록 화면에서 AI 읽기가 한도 등으로 실패한 채 저장한 상품을 나중에 채울 때)
 *
 *   node scripts/readSizeCharts.js            # 최대 30개
 *   node scripts/readSizeCharts.js --limit 10
 *   node scripts/readSizeCharts.js --dry      # 대상만 보여 주고 끝
 *
 * - 상의(category=top)만. 하의·신발은 AI 읽기를 하지 않음
 * - 이미지는 메모리에서만 받고, 결과는 .cache/sizechart/에 저장해 다시 돌리면 재사용
 * - 한도(429)에 걸리면 남은 상품은 건너뛰고 멈춤. 다시 실행하면 이어서 진행
 * - .env의 키 값은 출력하지 않음
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../api/_lib/cache.js';
import { readSizeCharts, MAX_BATCH } from '../api/_lib/sizeChartVision.js';
import { readCatalog, saveProduct } from '../api/_lib/catalogStore.js';
import { isFitReadyTop } from '../src/lib/productImport/sizeTable.js';

const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const args = process.argv.slice(2);
const limitArg = args.indexOf('--limit');
const limit = Math.min(MAX_BATCH, limitArg >= 0 ? Number(args[limitArg + 1]) || MAX_BATCH : MAX_BATCH);
const dry = args.includes('--dry');

const catalog = await readCatalog();
const targets = catalog.products
  .filter((p) => p.category === 'top' && p.sizeChart?.status === 'image' && p.sizeChart.imageUrl)
  .filter((p) => !p.sizes.some((s) => isFitReadyTop(s.measurements)))
  .slice(0, limit);

console.log(`대상 ${targets.length}개 (최대 ${limit})`);
for (const p of targets) console.log(` - ${p.id} ${p.display?.name ?? ''}`);
if (dry || !targets.length) process.exit(0);

const results = await readSizeCharts(targets.map((p) => ({ id: p.id, category: 'top', imageUrl: p.sizeChart.imageUrl })));
let ok = 0;
for (const r of results) {
  const p = targets.find((t) => t.id === r.id);
  if (!r.ok || !r.sizes.length) {
    console.log(`✗ ${r.id}: ${r.ok ? '사이즈를 찾지 못함' : r.error}`);
    continue;
  }
  const sizes = r.sizes.map((s) => ({ label: s.label, measurements: s.measurements, stock: { status: 'unknown', quantity: null } }));
  const fitReady = sizes.some((s) => isFitReadyTop(s.measurements));
  await saveProduct({
    ...p,
    sizes,
    fitReady,
    sizeChart: { ...p.sizeChart, source: 'vision', model: r.model, extractedAt: r.extractedAt, verified: false },
  });
  ok++;
  console.log(`✓ ${r.id}: ${sizes.length}개 사이즈 (${r.model}${r.cached ? ', 캐시' : ''})${fitReady ? '' : ' — 빈 값이 있어 핏 예측 제외'}`);
}
console.log(`완료 ${ok}/${targets.length}. 사람이 값을 확인한 뒤 등록 화면에서 '확인했어요'를 체크해 주세요.`);
