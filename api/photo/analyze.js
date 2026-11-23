// POST /api/photo/analyze — 사진 속 옷을 아이템별로 분석(비전 모델). 사람은 식별하지 않음.
//   { imageBase64, mime, allowGemini }
//   → { items: [...], provider, model, cached }
// 기본은 OpenRouter만. Gemini는 사용자가 안내(무료 등급은 입력이 서비스 개선에 쓰일 수 있음)에 동의했을 때만(allowGemini: true).
// OpenRouter가 실패하고 Gemini 키가 있으면 { needsGeminiConsent: true } 로 알려 줌.
// 이미지는 메모리에서만 다루고 저장하지 않음. 캐시에는 분석 결과(글자)만, 키는 이미지 해시.
import { askJsonCached } from '../_lib/aiClient.js';
import { hasAiKey } from '../_lib/deploy.js';
import { PHOTO_PROMPT, normalizeAnalysis } from '../../src/lib/photo/photoAnalysis.js';

const CACHE_GROUP = 'photo';
const PROMPT_VERSION = 2;
const MAX_IMAGE_BYTES = 6_000_000;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 지원합니다.' });
  const body = req.body ?? {};
  if (!hasAiKey()) return res.status(503).json({ error: 'AI 사진 분석은 시연 노트북에서 동작해요.', noAiKey: true });
  const base64 = String(body.imageBase64 ?? '').replace(/^data:[^,]*,/, '');
  const mime = /^image\/(png|jpe?g|webp)$/i.test(body.mime ?? '') ? body.mime : 'image/jpeg';
  if (!base64) return res.status(400).json({ error: '사진이 필요합니다.' });
  if (base64.length * 0.75 > MAX_IMAGE_BYTES) return res.status(413).json({ error: '사진이 너무 커요(6MB 이하).' });
  const allowGemini = body.allowGemini === true;
  try {
    const r = await askJsonCached(CACHE_GROUP, `v${PROMPT_VERSION}|${base64}`, { prompt: PHOTO_PROMPT, image: { base64, mime } }, { allowGemini });
    return res.status(200).json({ ...normalizeAnalysis(r.json), provider: r.provider, model: r.model, cached: r.cached });
  } catch (e) {
    const geminiAvailable = !allowGemini && Boolean(process.env.GEMINI_API_KEY);
    if (e.noAiKey || geminiAvailable) return res.status(502).json({ error: 'OpenRouter 사진 분석이 지금 안 돼요.', needsGeminiConsent: geminiAvailable });
    return res.status(e.rateLimited ? 429 : 502).json({ error: e.message });
  }
}
