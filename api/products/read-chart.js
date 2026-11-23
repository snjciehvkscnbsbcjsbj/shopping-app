// POST /api/products/read-chart — 상의 실측표 이미지를 비전 AI로 읽음 (상의만, 한 번에 최대 30개)
//   { category: 'top', imageUrl }                 : 페이지의 실측표 이미지 주소 (메모리로만 받음)
//   { category: 'top', imageBase64, mime }        : 사용자가 직접 올린 실측표 이미지
//   { items: [{ id, category, imageUrl | imageBase64, mime }] }  : 여러 건
// 배포판(Vercel): 외부 이미지 주소는 받지 않음. AI 키가 없으면 에러 대신 '직접 입력' 안내(503, noAiKey)
import { readSizeChart, readSizeCharts, MAX_BATCH } from '../_lib/sizeChartVision.js';
import { isHosted, hasAiKey, HOSTED_FETCH_OFF, NO_AI_KEY } from '../_lib/deploy.js';

const isTop = (c) => c === 'top';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 지원합니다.' });
  const body = req.body ?? {};
  const batch = Array.isArray(body.items);
  // 1) 입력 검사(키가 없어도 같은 안내를 줌)
  if (batch) {
    if (body.items.length > MAX_BATCH) return res.status(400).json({ error: `한 번에 최대 ${MAX_BATCH}개까지입니다.` });
    if (body.items.some((it) => !isTop(it.category))) return res.status(400).json({ error: '실측표 AI 읽기는 상의만 지원합니다.' });
  } else if (!isTop(body.category)) {
    return res.status(400).json({ error: '실측표 AI 읽기는 상의만 지원합니다. 하의·신발은 글자 실측만 저장합니다.' });
  }
  // 2) 배포판에서는 서버가 외부 이미지 주소를 대신 가져오지 않음(직접 올린 이미지만)
  const usesUrl = batch ? body.items.some((it) => it?.imageUrl) : Boolean(body.imageUrl);
  if (isHosted() && usesUrl) return res.status(403).json({ error: HOSTED_FETCH_OFF, hostedOff: true });
  // 3) 키가 없으면 에러 대신 안내: 화면은 '직접 입력' 흐름으로 이어감
  if (!hasAiKey()) return res.status(503).json({ error: NO_AI_KEY, noAiKey: true });
  try {
    if (batch) return res.status(200).json({ results: await readSizeCharts(body.items) });
    return res.status(200).json(await readSizeChart(body));
  } catch (e) {
    return res.status(e.rateLimited ? 429 : 502).json({ error: e.message });
  }
}
