// 코디 추천·사진 검색 공통 AI 호출(JSON 답).
// 규칙(sizeChartVision.js와 같음): OpenRouter 무료 모델 우선 → 실패·한도(429)면 Gemini(허용할 때만).
// 재시도는 전체에서 최대 1번. 같은 입력은 .cache/<group>/ 에서 응답. 키 값은 로그·응답·오류에 넣지 않음.
import { parseModelJson } from './sizeChartVision.js';
import { readCache, writeCache, sha256 } from './cache.js';

export const DEFAULT_OPENROUTER_VISION_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
// 글자만 다루는 코디 순위도 같은 모델이 빠름(확인: 1.5초, 텍스트 전용 무료 모델은 8초대)
export const DEFAULT_OPENROUTER_TEXT_MODEL = DEFAULT_OPENROUTER_VISION_MODEL;
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export class AiError extends Error {
  constructor(provider, message, status = 0) {
    super(`${provider}: ${message}`);
    this.provider = provider;
    this.status = status;
  }
}

/** 오류 본문에서 메시지만, 혹시 섞인 키는 가림 */
export function scrub(text, secrets) {
  let s = String(text ?? '');
  try {
    const j = JSON.parse(s);
    s = j?.error?.message ?? j?.message ?? '';
  } catch {
    /* 글자 그대로 */
  }
  s = s.slice(0, 200);
  for (const k of secrets) if (k) s = s.split(k).join('***');
  return s.replace(/\s+/g, ' ');
}

/** { prompt, image?: { base64, mime }, vision } → { text, model } */
async function callOpenRouter(req, env) {
  const key = env.OPENROUTER_API_KEY;
  const model = req.image
    ? env.OPENROUTER_VISION_MODEL || DEFAULT_OPENROUTER_VISION_MODEL
    : env.OPENROUTER_TEXT_MODEL || DEFAULT_OPENROUTER_TEXT_MODEL;
  if (!key) throw new AiError('OpenRouter', '키 없음');
  const content = req.image
    ? [
        { type: 'text', text: req.prompt },
        { type: 'image_url', image_url: { url: `data:${req.image.mime};base64,${req.image.base64}` } },
      ]
    : req.prompt;
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'fit-shopping-app' },
    body: JSON.stringify({ model, temperature: 0.2, messages: [{ role: 'user', content }] }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new AiError('OpenRouter', `응답 ${res.status} ${scrub(await res.text(), [key])}`, res.status);
  const data = await res.json();
  if (data?.error) throw new AiError('OpenRouter', scrub(data.error.message ?? data.error.code, [key]), Number(data.error.code) || 0);
  return { text: data?.choices?.[0]?.message?.content ?? '', model };
}

async function callGemini(req, env) {
  const key = env.GEMINI_API_KEY;
  const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  if (!key) throw new AiError('Gemini', '키 없음');
  const parts = [{ text: req.prompt }];
  if (req.image) parts.push({ inline_data: { mime_type: req.image.mime, data: req.image.base64 } });
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new AiError('Gemini', `응답 ${res.status} ${scrub(await res.text(), [key])}`, res.status);
  const data = await res.json();
  return { text: data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '', model };
}

export const PROVIDERS = [
  { name: 'openrouter', call: callOpenRouter, enabled: (env) => Boolean(env.OPENROUTER_API_KEY) },
  { name: 'gemini', call: callGemini, enabled: (env) => Boolean(env.GEMINI_API_KEY) },
];

/** 지금 쓸 수 있는 제공자(키 유무만, 값은 내보내지 않음) */
export function aiStatus(env = process.env) {
  return { openrouter: Boolean(env.OPENROUTER_API_KEY), gemini: Boolean(env.GEMINI_API_KEY) };
}

/**
 * JSON 답 받기. allowGemini=false면 OpenRouter만.
 * 재시도: 전체 최대 1번(마지막 제공자가 429가 아닌 오류로 실패했을 때).
 * 실패하면 Error { tried, rateLimited, geminiAvailable } 을 던짐.
 */
export async function askJson(req, { env = process.env, providers = PROVIDERS, allowGemini = true } = {}) {
  const active = providers.filter((p) => p.enabled(env) && (allowGemini || p.name !== 'gemini'));
  if (!active.length) throw Object.assign(new Error('AI 키가 없습니다.'), { noAiKey: true });
  const errors = [];
  let retries = 1;
  for (let i = 0; i < active.length; i++) {
    const p = active[i];
    try {
      const { text, model } = await p.call(req, env);
      return { provider: p.name, model, json: parseModelJson(text) };
    } catch (e) {
      errors.push(e.message ?? String(e));
      if (i === active.length - 1 && retries > 0 && e.status !== 429) {
        retries--;
        i--;
      }
    }
  }
  const err = new Error(`AI 응답을 받지 못했습니다 (${errors.join(' / ')})`);
  err.rateLimited = /\b429\b/.test(errors.join(' '));
  err.geminiAvailable = !allowGemini && providers.some((p) => p.name === 'gemini' && p.enabled(env));
  throw err;
}

/** 같은 입력이면 캐시에서. cacheKeyText가 같으면 같은 답(제공자 상관없이) */
export async function askJsonCached(group, cacheKeyText, req, opts = {}) {
  const key = sha256(cacheKeyText);
  const hit = await readCache(group, key);
  if (hit) return { ...hit, cached: true };
  const result = await askJson(req, opts);
  try {
    await writeCache(group, key, result);
  } catch {
    /* 읽기 전용 파일 시스템(배포판)이면 캐시 없이 */
  }
  return { ...result, cached: false };
}
