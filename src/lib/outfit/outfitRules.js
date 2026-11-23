// 규칙 기반 코디 추천. 상의 상세 → 하의+신발, 하의 상세 → 상의+신발. 순수 함수.
//  1) 후보 거르기: 성별 일치(공용 허용), 3D로 입어볼 수 있음, 내 체형에 '작음' 배지 제외
//  2) 점수: 색 조화(baseColour) · 상황(usage) · 계절(season) · 종류 조합 감점
//  3) 세트: 슬롯마다 상위 후보끼리 묶고, 같은 상품이 여러 세트에 겹치지 않게 고름
// AI는 이 후보 세트 중에서 순위와 한 줄 이유만 정함(outfitAi).
import { slotOf, canTryOnProduct } from '../catalog.js';
import { pairScore, colourKo, usageKo, seasonKo, effectiveColour, effectiveUsage, josa } from './colorRules.js';

/** 기준 상품 슬롯 → 추천할 두 슬롯 */
export function companionSlots(base) {
  const slot = slotOf(base);
  if (slot === 'top') return ['bottom', 'shoes'];
  if (slot === 'bottom') return ['top', 'shoes'];
  return null;
}

const genderOk = (base, p) => !base?.gender || base.gender === 'unisex' || p.gender === base.gender || p.gender === 'unisex';

/** 슬롯별 후보(점수순). badges: 상품 id → 내 체형 핏 배지 */
export function slotCandidates(base, products, slot, { badges = new Map(), limit = 8 } = {}) {
  return products
    .filter((p) => p.id !== base.id && slotOf(p) === slot && genderOk(base, p) && canTryOnProduct(p) && badges.get(p.id)?.status !== 'tight')
    .map((p) => ({ p, ...pairScore(base, p) }))
    .sort((a, b) => b.score - a.score || (a.p.id < b.p.id ? -1 : 1))
    .slice(0, limit);
}

/**
 * 후보 세트. 결과: [{ id: 's1', items: { bottom: product, shoes: product }, score, parts }]
 * 같은 상품은 한 세트에만 씀(다양하게).
 */
export function buildOutfitSets(base, products, { badges = new Map(), count = 3, perSlot = 8 } = {}) {
  const slots = companionSlots(base);
  if (!base || !slots) return [];
  const [s1, s2] = slots;
  const c1 = slotCandidates(base, products, s1, { badges, limit: perSlot });
  const c2 = slotCandidates(base, products, s2, { badges, limit: perSlot });
  const combos = [];
  for (const a of c1) {
    for (const b of c2) {
      const ab = pairScore(a.p, b.p);
      const score = a.score + b.score + 0.7 * ab.score;
      combos.push({ items: { [s1]: a.p, [s2]: b.p }, score, parts: { [s1]: a, [s2]: b, pair: ab } });
    }
  }
  combos.sort((x, y) => y.score - x.score || (x.items[s1].id + x.items[s2].id < y.items[s1].id + y.items[s2].id ? -1 : 1));
  const used = new Set();
  const sets = [];
  for (const c of combos) {
    if (sets.length >= count) break;
    if (used.has(c.items[s1].id) || used.has(c.items[s2].id)) continue;
    used.add(c.items[s1].id);
    used.add(c.items[s2].id);
    sets.push({ id: `s${sets.length + 1}`, ...c, score: Math.round(c.score * 1000) / 1000 });
  }
  return sets;
}

const SLOT_KO = { top: '상의', bottom: '하의', shoes: '신발' };

/** 규칙 점수로 만드는 한국어 한 줄 이유 */
export function ruleReason(base, set) {
  const baseSlot = slotOf(base);
  const [s1, s2] = Object.keys(set.items);
  const main = set.items[s1];
  const mainPart = set.parts?.[s1] ?? pairScore(base, main);
  const baseC = colourKo(effectiveColour(base));
  const mainC = colourKo(effectiveColour(main));
  let color;
  switch (mainPart.color.kind) {
    case 'accent':
      color = `${mainC} ${SLOT_KO[s1]}가 ${baseC} ${SLOT_KO[baseSlot]}의 색을 살려 줘요`;
      break;
    case 'neutral':
    case 'same':
      color = `${baseC}·${mainC} 기본색이라 깔끔하게 어울려요`;
      break;
    case 'tonal':
      color = `${josa(baseC, '와/과')} ${josa(mainC, '로/으로')} 톤을 맞췄어요`;
      break;
    default:
      color = `${mainC} ${SLOT_KO[s1]}로 색 대비를 줬어요`;
  }
  const use = effectiveUsage(base);
  const extra = mainPart.usage >= 0.8 && usageKo(use) ? `${usageKo(use)} 무드` : seasonKo(base.season) && mainPart.season >= 0.8 ? `${seasonKo(base.season)} 시즌` : '';
  const shoe = set.items[s2];
  const shoeC = colourKo(effectiveColour(shoe));
  const tail = `${extra ? `, ${extra}에` : ','} ${shoeC} ${josa(SLOT_KO[s2], '로/으로')} 마무리`;
  return `${color}${tail}.`;
}

/** 규칙 결과에 이유를 붙인 최종 형태 */
export function ruleRecommendations(base, products, opts = {}) {
  return buildOutfitSets(base, products, opts).map((s) => ({ ...s, reason: ruleReason(base, s), by: 'rule' }));
}

/**
 * AI 순위 적용: ranking [{ set, reason }] 중 후보에 있는 세트만 받아들이고, 모자라면 규칙 순서로 채움.
 * 후보에 없는 세트·상품은 무시.
 */
export function applyAiRanking(ruleSets, ranking, count = 3) {
  const byId = new Map(ruleSets.map((s) => [s.id, s]));
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(ranking) ? ranking : []) {
    const s = byId.get(String(r?.set ?? ''));
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    const reason = typeof r.reason === 'string' && r.reason.trim() ? r.reason.trim().slice(0, 80) : s.reason;
    out.push({ ...s, reason, by: 'ai' });
    if (out.length >= count) return out;
  }
  for (const s of ruleSets) {
    if (out.length >= count) break;
    if (!seen.has(s.id)) out.push(s);
  }
  return out;
}

/** AI에 보낼 짧은 상품 설명(이름·색·상황·계절·핏) */
export function describeForAi(p) {
  return {
    id: p.id,
    name: p.display?.name ?? '',
    type: p.articleType ?? p.subCategory ?? '',
    color: p.baseColour ?? p.color ?? '',
    usage: effectiveUsage(p),
    season: p.season ?? '',
    fit: p.fitType ?? '',
  };
}
