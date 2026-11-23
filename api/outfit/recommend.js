// POST /api/outfit/recommend — 규칙으로 고른 코디 후보 세트 중 AI가 순위와 한국어 한 줄 이유만 정함.
//   { base: 상품 요약, sets: [{ id, items: [상품 요약] }], body: '체형 요약' }
//   → { ranking: [{ set, reason }], provider, model, cached }
// 후보에 없는 세트 id는 버림(카탈로그에 없는 상품을 AI가 지어내도 무시). 키가 없으면 503 noAiKey → 화면은 규칙 결과 그대로.
import { askJsonCached } from '../_lib/aiClient.js';
import { hasAiKey } from '../_lib/deploy.js';

const CACHE_GROUP = 'outfit';
const PROMPT_VERSION = 1;
const MAX_SETS = 10;

const short = (v, n = 40) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
const describe = (p) => [short(p?.name), short(p?.type, 20), short(p?.color, 20), short(p?.usage, 15), short(p?.season, 10), short(p?.fit, 12)].filter(Boolean).join(' / ');

export function buildPrompt({ base, sets, body }) {
  const lines = sets.map((s) => `${s.id}: ${s.items.map(describe).join(' + ')}`).join('\n');
  return `너는 패션 스타일리스트야. 기준 상품과 어울리는 코디 세트를 아래 후보 중에서만 골라 순위를 매겨 줘.
기준 상품: ${describe(base)}
${body ? `입는 사람 체형: ${short(body, 80)}\n` : ''}후보 세트(이름 / 종류 / 색 / 상황 / 계절 / 핏):
${lines}
- 후보 목록에 있는 세트 id만 써. 새 상품을 만들지 마.
- 가장 잘 어울리는 3개를 골라 순서대로.
- reason은 한국어 한 문장(40자 안팎), 색 조화·상황·계절·체형 중 핵심 이유. 상품 id는 쓰지 마.
JSON만 답해: {"ranking":[{"set":"s1","reason":"..."}]}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 지원합니다.' });
  const body = req.body ?? {};
  const sets = Array.isArray(body.sets) ? body.sets.slice(0, MAX_SETS).filter((s) => s && typeof s.id === 'string' && Array.isArray(s.items)) : [];
  if (!body.base || !sets.length) return res.status(400).json({ error: '기준 상품과 후보 세트가 필요합니다.' });
  if (!hasAiKey()) return res.status(503).json({ error: 'AI 키가 없어 기본 추천을 보여 줘요.', noAiKey: true });
  const ids = new Set(sets.map((s) => s.id));
  const prompt = buildPrompt({ base: body.base, sets, body: body.body });
  try {
    const r = await askJsonCached(CACHE_GROUP, `v${PROMPT_VERSION}|${prompt}`, { prompt });
    const ranking = (Array.isArray(r.json?.ranking) ? r.json.ranking : [])
      .filter((x) => ids.has(String(x?.set)))
      .map((x) => ({ set: String(x.set), reason: short(x.reason, 80).trim() }));
    return res.status(200).json({ ranking, provider: r.provider, model: r.model, cached: r.cached });
  } catch (e) {
    return res.status(e.rateLimited ? 429 : 502).json({ error: e.message });
  }
}
