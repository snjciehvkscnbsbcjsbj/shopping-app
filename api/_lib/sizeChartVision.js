// 상의 실측표 이미지 → 비전 모델로 읽어 사이즈별 실측(어깨너비·가슴단면·총장·소매길이·소매통).
// 순서: OpenRouter 무료 비전 모델 → 실패하거나 한도(429)면 Gemini 무료. 재시도는 전체에서 최대 1번.
// 이미지는 메모리에서만 다루고 저장하지 않음. 결과(표 글자)만 .cache/sizechart/에 저장해 재사용.
// API 키 값은 절대 로그·응답·오류 메시지에 넣지 않음.
import { parseSizeTable, TOP_FIELDS } from '../../src/lib/productImport/sizeTable.js';
import { fetchLimited } from './safeFetch.js';
import { readCache, writeCache, sha256 } from './cache.js';

export const DEFAULT_OPENROUTER_VISION_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const MAX_BATCH = 30;
const MAX_IMAGE_BYTES = 8_000_000;
const CACHE_GROUP = 'sizechart';
const CACHE_VERSION = 1;

const PROMPT = `이 이미지는 옷(상의) 상세페이지의 실측 사이즈표야. 표에 적힌 글자와 숫자를 그대로 옮겨 줘.
- 단위는 cm. 인치(inch)로 적혀 있으면 cm로 바꿔(×2.54, 소수 첫째 자리).
- columns에는 표의 측정 항목 머리글을 원문 그대로(예: "총장", "어깨너비", "가슴단면", "가슴둘레", "소매길이", "소매통").
- rows에는 사이즈마다 label(예: "S", "M", "1", "95")과 columns 순서대로 values(숫자). 읽을 수 없거나 칸이 없으면 null.
- 추측해서 숫자를 만들지 마. 사이즈표가 아니면 {"columns":[],"rows":[]}.
JSON만 답해: {"columns":["..."],"rows":[{"label":"S","values":[68,48,null]}]}`;

class VisionError extends Error {
  constructor(provider, message, status = 0) {
    super(`${provider}: ${message}`);
    this.provider = provider;
    this.status = status;
  }
}

/** 오류 본문에서 사람이 읽을 메시지만 꺼냄(계정 ID 등 다른 필드는 버림). 혹시 섞인 키도 지우고 짧게 */
function scrub(text, secrets) {
  let s = String(text ?? '');
  try {
    const j = JSON.parse(s);
    s = j?.error?.message ?? j?.message ?? '';
  } catch {
    /* JSON이 아니면 앞부분만 */
  }
  s = s.slice(0, 200);
  for (const k of secrets) if (k) s = s.split(k).join('***');
  return s.replace(/\s+/g, ' ');
}

/** 모델 답에서 JSON 객체만 꺼냄 (```json 블록, 앞뒤 설명 허용) */
export function parseModelJson(text) {
  const s = String(text ?? '');
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const body = fenced ?? s;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('JSON 없음');
  return JSON.parse(body.slice(start, end + 1));
}

/** 모델 답(JSON) → 사이즈별 상의 실측. 둘레는 단면으로 환산, 못 읽은 값 null */
export function modelTableToSizes(json) {
  const columns = Array.isArray(json?.columns) ? json.columns.map(String) : [];
  const rows = Array.isArray(json?.rows) ? json.rows : [];
  const table = [['사이즈', ...columns], ...rows.map((r) => [String(r?.label ?? ''), ...(Array.isArray(r?.values) ? r.values : []).map((v) => (v == null ? '' : String(v)))])];
  const parsed = parseSizeTable(table, 'top');
  const sizes = parsed.sizes.map((s) => ({
    label: s.label,
    measurements: Object.fromEntries(TOP_FIELDS.map((f) => [f, s.measurements[f] ?? null])),
  }));
  return { table, sizes, fields: parsed.fields };
}

async function callOpenRouter({ base64, mime }, env) {
  const key = env.OPENROUTER_API_KEY;
  const model = env.OPENROUTER_VISION_MODEL || DEFAULT_OPENROUTER_VISION_MODEL;
  if (!key) throw new VisionError('OpenRouter', '키 없음');
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'fit-shopping-app' },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: PROMPT },
            { type: 'image_url', image_url: { url: `data:${mime};base64,${base64}` } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new VisionError('OpenRouter', `응답 ${res.status} ${scrub(await res.text(), [key])}`, res.status);
  const data = await res.json();
  if (data?.error) throw new VisionError('OpenRouter', scrub(data.error.message ?? data.error.code, [key]), Number(data.error.code) || 0);
  return { text: data?.choices?.[0]?.message?.content ?? '', model };
}

async function callGemini({ base64, mime }, env) {
  const key = env.GEMINI_API_KEY;
  const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  if (!key) throw new VisionError('Gemini', '키 없음');
  // 키는 주소(쿼리)가 아니라 헤더로 보냄 → 주소가 로그에 찍혀도 키가 남지 않음
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: mime, data: base64 } }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new VisionError('Gemini', `응답 ${res.status} ${scrub(await res.text(), [key])}`, res.status);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  return { text, model };
}

const PROVIDERS = [
  { name: 'openrouter', call: callOpenRouter, enabled: (env) => Boolean(env.OPENROUTER_API_KEY) },
  { name: 'gemini', call: callGemini, enabled: (env) => Boolean(env.GEMINI_API_KEY) },
];

/**
 * 이미지 1장 읽기. OpenRouter가 실패/429면 Gemini로. 같은 제공자 재시도는 전체 최대 1번
 * (마지막 제공자가 429가 아닌 오류로 실패했을 때만).
 */
export async function readImageWithFallback(image, { env = process.env, providers = PROVIDERS } = {}) {
  const active = providers.filter((p) => p.enabled(env));
  if (!active.length) throw new Error('OPENROUTER_API_KEY 또는 GEMINI_API_KEY를 .env에 넣어 주세요.');
  const errors = [];
  let retries = 1;
  for (let i = 0; i < active.length; i++) {
    const p = active[i];
    try {
      const { text, model } = await p.call(image, env);
      const json = parseModelJson(text);
      return { provider: p.name, model, json };
    } catch (e) {
      errors.push(e.message ?? String(e));
      const isLast = i === active.length - 1;
      if (isLast && retries > 0 && e.status !== 429) {
        retries--;
        i--; // 같은 제공자 한 번 더
      }
    }
  }
  const err = new Error(`실측표를 읽지 못했습니다 (${errors.join(' / ')})`);
  err.rateLimited = /\b429\b/.test(errors.join(' '));
  throw err;
}

/**
 * 실측표 1건. source: { imageUrl } 또는 { imageBase64, mime }.
 * 결과: { sizes, table, provider, model, extractedAt, cached }
 */
export async function readSizeChart(source, opts = {}) {
  let key;
  if (source.imageUrl) key = `url-${sha256(`v${CACHE_VERSION}|${source.imageUrl}`)}`;
  if (key) {
    const hit = await readCache(CACHE_GROUP, key);
    if (hit) return { ...hit, cached: true };
  }
  let base64;
  let mime;
  if (source.imageUrl) {
    const { buffer, contentType } = await fetchLimited(source.imageUrl, { maxBytes: MAX_IMAGE_BYTES, accept: /^image\// });
    base64 = buffer.toString('base64');
    mime = contentType;
  } else if (source.imageBase64) {
    base64 = String(source.imageBase64).replace(/^data:[^,]*,/, '');
    mime = /^image\/(png|jpe?g|webp|gif)$/i.test(source.mime ?? '') ? source.mime : 'image/png';
    if (base64.length * 0.75 > MAX_IMAGE_BYTES) throw new Error('이미지가 너무 큽니다(8MB 이하).');
  } else {
    throw new Error('이미지 주소나 파일이 필요합니다.');
  }
  const imgKey = `img-${sha256(`v${CACHE_VERSION}|${base64}`)}`;
  const hit = await readCache(CACHE_GROUP, imgKey);
  if (hit) {
    if (key) await writeCache(CACHE_GROUP, key, hit);
    return { ...hit, cached: true };
  }

  const { provider, model, json } = await readImageWithFallback({ base64, mime }, opts);
  const { sizes, table } = modelTableToSizes(json);
  const result = { sizes, table, provider, model, extractedAt: new Date().toISOString() };
  await writeCache(CACHE_GROUP, imgKey, result);
  if (key) await writeCache(CACHE_GROUP, key, result);
  return { ...result, cached: false };
}

/** 여러 건(최대 30). 한 건씩 차례로 처리하고, 한도(429)에 걸리면 남은 건은 멈춤 */
export async function readSizeCharts(items, opts = {}) {
  if (items.length > MAX_BATCH) throw new Error(`한 번에 최대 ${MAX_BATCH}개까지 읽을 수 있습니다.`);
  const results = [];
  let stopped = false;
  for (const item of items) {
    if (stopped) {
      results.push({ id: item.id, ok: false, error: '한도에 걸려 건너뜀', skipped: true });
      continue;
    }
    try {
      results.push({ id: item.id, ok: true, ...(await readSizeChart(item, opts)) });
    } catch (e) {
      results.push({ id: item.id, ok: false, error: e.message });
      if (e.rateLimited) stopped = true;
    }
  }
  return results;
}
