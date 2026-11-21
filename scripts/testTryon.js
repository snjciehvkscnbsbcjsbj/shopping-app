#!/usr/bin/env node
/**
 * fal.ai 가상 피팅 1회 호출 테스트.
 *
 * 사용법:
 *   node scripts/testTryon.js <마네킹 이미지> <옷 이미지> [--model fashn|kolors] [--category tops|bottoms|one-pieces|auto]
 *   npm run test:tryon -- <마네킹 이미지> <옷 이미지>
 *
 * - 이미지 인자는 로컬 파일 경로 또는 http(s) URL 모두 가능 (로컬 파일은 fal 스토리지에 업로드)
 * - FAL_KEY는 프로젝트 루트의 .env에서만 읽음
 * - 결과는 output/tryon-<시각>.<확장자> 와 같은 이름의 .json(원본 응답)으로 저장
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fal } from '@fal-ai/client';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = path.join(ROOT, 'output');

// 지원 모델: 엔드포인트 ID와 입력 형식이 서로 달라서 어댑터로 맞춤
const MODELS = {
  fashn: {
    endpoint: 'fal-ai/fashn/tryon/v1.6',
    buildInput: (person, garment, category) => ({
      model_image: person,
      garment_image: garment,
      category,
      mode: 'balanced',
      output_format: 'png',
    }),
  },
  kolors: {
    endpoint: 'fal-ai/kling/v1-5/kolors-virtual-try-on',
    buildInput: (person, garment) => ({
      human_image_url: person,
      garment_image_url: garment,
    }),
  },
};

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

function parseArgs(argv) {
  const positional = [];
  const opts = { model: 'fashn', category: 'auto' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model') opts.model = argv[++i];
    else if (a === '--category') opts.category = argv[++i];
    else if (a === '-h' || a === '--help') opts.help = true;
    else positional.push(a);
  }
  return { positional, opts };
}

function usage(code = 1) {
  console.log(
    '사용법: node scripts/testTryon.js <마네킹 이미지> <옷 이미지> [--model fashn|kolors] [--category tops|bottoms|one-pieces|auto]',
  );
  process.exit(code);
}

function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath); // Node >= 20.12
  if (!process.env.FAL_KEY) {
    console.error('FAL_KEY가 없습니다. .env.example을 .env로 복사하고 FAL_KEY를 채워주세요.');
    process.exit(1);
  }
}

// URL이면 그대로, 로컬 파일이면 fal 스토리지에 올리고 URL 반환
async function toImageUrl(input) {
  if (/^https?:\/\//i.test(input)) return input;
  const filePath = path.resolve(input);
  if (!existsSync(filePath)) throw new Error(`파일을 찾을 수 없습니다: ${filePath}`);
  const type = MIME[path.extname(filePath).toLowerCase()];
  if (!type) throw new Error(`지원하지 않는 이미지 형식입니다 (png/jpg/webp): ${filePath}`);
  const blob = new Blob([await readFile(filePath)], { type });
  console.log(`업로드 중: ${path.basename(filePath)}`);
  return fal.storage.upload(blob);
}

// 모델마다 응답 모양이 달라서 이미지 URL만 뽑아냄
function extractImageUrl(data) {
  return data?.images?.[0]?.url ?? data?.image?.url ?? null;
}

async function main() {
  const { positional, opts } = parseArgs(process.argv.slice(2));
  if (opts.help) usage(0);
  if (positional.length !== 2) usage();
  const model = MODELS[opts.model];
  if (!model) {
    console.error(`알 수 없는 모델: ${opts.model} (가능: ${Object.keys(MODELS).join(', ')})`);
    process.exit(1);
  }

  loadEnv();
  fal.config({ credentials: process.env.FAL_KEY });

  const [personUrl, garmentUrl] = await Promise.all(positional.map(toImageUrl));
  const input = model.buildInput(personUrl, garmentUrl, opts.category);

  console.log(`호출: ${model.endpoint}`);
  const started = Date.now();
  const result = await fal.subscribe(model.endpoint, {
    input,
    logs: true,
    onQueueUpdate: (u) => {
      if (u.status === 'IN_QUEUE') console.log(`  대기 중... (position ${u.queue_position ?? '?'})`);
      if (u.status === 'IN_PROGRESS') u.logs?.forEach((l) => console.log(`  ${l.message}`));
    },
  });
  console.log(`완료 (${((Date.now() - started) / 1000).toFixed(1)}s), requestId=${result.requestId}`);

  await mkdir(OUTPUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = path.join(OUTPUT_DIR, `tryon-${opts.model}-${stamp}`);
  await writeFile(`${base}.json`, JSON.stringify({ endpoint: model.endpoint, input, result: result.data }, null, 2));

  const imageUrl = extractImageUrl(result.data);
  if (!imageUrl) {
    console.error(`응답에서 이미지 URL을 찾지 못했습니다. 원본 응답: ${base}.json`);
    process.exit(1);
  }
  const res = await fetch(imageUrl);
  if (!res.ok) throw new Error(`결과 이미지 다운로드 실패: HTTP ${res.status}`);
  const ext = (res.headers.get('content-type') ?? '').includes('jpeg') ? 'jpg' : 'png';
  await writeFile(`${base}.${ext}`, Buffer.from(await res.arrayBuffer()));

  console.log(`저장됨:\n  ${path.relative(ROOT, `${base}.${ext}`)}\n  ${path.relative(ROOT, `${base}.json`)}`);
}

main().catch((err) => {
  // fal 클라이언트 에러는 body에 상세 사유가 들어있음
  console.error('실패:', err.message);
  if (err.body) console.error(JSON.stringify(err.body, null, 2));
  process.exit(1);
});
