// POST /api/products/read-chart — 상의 실측표 이미지를 비전 AI로 읽음 (상의만, 한 번에 최대 30개)
//   { category: 'top', imageUrl }                 : 페이지의 실측표 이미지 주소 (메모리로만 받음)
//   { category: 'top', imageBase64, mime }        : 사용자가 직접 올린 실측표 이미지
//   { items: [{ id, category, imageUrl | imageBase64, mime }] }  : 여러 건
import { readSizeChart, readSizeCharts, MAX_BATCH } from '../_lib/sizeChartVision.js';

const isTop = (c) => c === 'top';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 지원합니다.' });
  const body = req.body ?? {};
  try {
    if (Array.isArray(body.items)) {
      if (body.items.length > MAX_BATCH) return res.status(400).json({ error: `한 번에 최대 ${MAX_BATCH}개까지입니다.` });
      const notTop = body.items.filter((it) => !isTop(it.category));
      if (notTop.length) return res.status(400).json({ error: '실측표 AI 읽기는 상의만 지원합니다.' });
      return res.status(200).json({ results: await readSizeCharts(body.items) });
    }
    if (!isTop(body.category)) return res.status(400).json({ error: '실측표 AI 읽기는 상의만 지원합니다. 하의·신발은 글자 실측만 저장합니다.' });
    const result = await readSizeChart(body);
    return res.status(200).json(result);
  } catch (e) {
    return res.status(e.rateLimited ? 429 : 502).json({ error: e.message });
  }
}
