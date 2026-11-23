// 메인·상세 화면의 '내 체형 기준' 핏 배지, 검색, 정렬. 순수 함수.
//  - 상의: 핏 예측(fitPredict) — 추천 사이즈의 판정에 끼임이 있으면 작음, 여유만 있으면 여유, 아니면 잘 맞음
//  - 하의: 허리·엉덩이·허벅지·총장(인심 기준)·밑위. 기장이 길기만 한 건 '수선'이라 배지에서는 잘 맞음으로 봄
//  - 신발: 발 길이 + 여유(운동화 5~10mm, 구두 3~7mm)
import { predictAllSizes, predictAllBottomSizes, predictShoeFit, FIT } from '../fitPredict.js';
import { hasFitMeasurements, productName, productBrand, productPrice, isVerifiedProduct, isTopLike } from '../catalog.js';

export const BADGE = {
  fit: { label: '잘 맞음', tone: 'fit' },
  loose: { label: '여유', tone: 'loose' },
  tight: { label: '작음', tone: 'tight' },
};

const statusOf = (parts) => {
  const tight = parts.filter((p) => p.status === FIT.TIGHT).length;
  // 하의 기장 '수선'(길기만 함)은 배지에서는 여유로 치지 않음
  const loose = parts.filter((p) => p.status === FIT.LOOSE && !(p.part === 'length' && p.statusLabel === '수선')).length;
  return { tight, loose, status: tight ? 'tight' : loose ? 'loose' : 'fit', score: tight * 3 + loose };
};

/** 상의 사이즈별 판정 + 추천 사이즈(끼임 적은 → 여유 적은, 품절 제외) */
export function topFitBySize(body, product) {
  if (!body || !hasFitMeasurements(product)) return null;
  const results = predictAllSizes(body, product).map((r) => ({ ...r, ...statusOf(r.parts) }));
  if (!results.length) return null;
  const available = results.filter((r) => r.stock?.status !== 'out_of_stock');
  const pool = available.length ? available : results;
  const best = pool.reduce((a, r) => (r.score < a.score ? r : a));
  return { sizes: results, recommended: best.size, best };
}

/** 하의 사이즈별 판정(허리·엉덩이·허벅지·총장·밑위) + 추천 사이즈 */
export function bottomFitBySize(body, product) {
  if (!body?.waistCirc || product?.category !== 'bottom') return null;
  const results = predictAllBottomSizes(body, product).map((r) => ({ ...r, status: statusOf(r.parts).status }));
  if (!results.length) return null;
  const available = results.filter((r) => r.stock?.status !== 'out_of_stock');
  const pool = available.length ? available : results;
  const best = pool.reduce((a, r) => (r.score < a.score ? r : a));
  return { sizes: results, recommended: best.size, best };
}

/** 신발 사이즈별 판정 + 추천 사이즈 + 발볼 안내 */
export function shoeFitBySize(body, product) {
  const r = predictShoeFit(body, product);
  if (!r) return null;
  return { ...r, best: { ...r.best, score: r.best.score } };
}

export function fitBySize(body, product) {
  if (isTopLike(product)) return topFitBySize(body, product);
  if (product?.category === 'shoes') return shoeFitBySize(body, product);
  return bottomFitBySize(body, product);
}

/** 상품 1개의 배지 { label, tone, size, score } 또는 null(배지 없음) */
export function fitBadge(body, product) {
  const r = fitBySize(body, product);
  if (!r) return null;
  const badge = product.category === 'shoes' && r.best.status === 'loose' ? { label: '큼', tone: 'loose' } : BADGE[r.best.status];
  return { ...badge, size: r.recommended, score: r.best.score, status: r.best.status };
}

/** 상품 id → 배지. 목록 전체를 한 번에 */
export function fitBadges(body, products) {
  const m = new Map();
  for (const p of products) {
    const b = fitBadge(body, p);
    if (b) m.set(p.id, b);
  }
  return m;
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '');

/** 검색: 이름·브랜드·원문 이름·세부 종류·색상. 공백으로 나눈 단어가 모두 들어 있으면 통과 */
export function searchProducts(products, query) {
  const words = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).map(norm);
  if (!words.length) return products;
  return products.filter((p) => {
    const hay = norm([productName(p), productBrand(p), p.originalName, p.subCategory, p.articleType, p.color, p.baseColour].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

export const CATEGORY_FILTERS = [
  { id: 'all', label: '전체' },
  { id: 'top', label: '상의' },
  { id: 'bottom', label: '하의' },
  { id: 'shoes', label: '신발' },
];

export function filterProducts(products, { category = 'all', gender = 'all', onlyFit = false, badges } = {}) {
  return products.filter((p) => {
    if (category === 'top' && !isTopLike(p)) return false;
    if (category !== 'all' && category !== 'top' && p.category !== category) return false;
    if (gender !== 'all' && p.gender !== gender && p.gender !== 'unisex') return false;
    if (onlyFit && badges?.get(p.id)?.status !== 'fit') return false;
    return true;
  });
}

export const SORTS = [
  { id: 'recommend', label: '추천순' },
  { id: 'price', label: '낮은 가격순' },
  { id: 'fit', label: '핏 잘 맞는 순' },
];

const FIT_RANK = { fit: 0, loose: 1, tight: 3 };

/**
 * 정렬. 원래 순서를 지키는 안정 정렬.
 *  - 추천순: 실측 확인 상품 → 핏(잘 맞음 > 여유 > 배지 없음 > 작음) → 원래 순서
 *  - 낮은 가격순: 가격 오름차순(가격 없음은 뒤)
 *  - 핏 잘 맞는 순: 추천 사이즈 판정 점수 오름차순(배지 없음은 뒤)
 */
export function sortProducts(products, mode, badges = new Map()) {
  const indexed = products.map((p, i) => ({ p, i }));
  const rankFit = (p) => {
    const b = badges.get(p.id);
    return b ? FIT_RANK[b.status] : 2;
  };
  let key;
  if (mode === 'price') key = ({ p }) => [productPrice(p) ?? Infinity];
  else if (mode === 'fit') key = ({ p }) => [badges.get(p.id)?.score ?? Infinity, rankFit(p)];
  else key = ({ p }) => [isVerifiedProduct(p) ? 0 : 1, rankFit(p)];
  const cmp = (a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
    return a.i - b.i;
  };
  return indexed.sort(cmp).map((x) => x.p);
}
