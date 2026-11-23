// 사진에서 뽑은 아이템 → 카탈로그의 비슷한 상품, 구매처 검색 링크, '이 조합 입어보기' 슬롯. 순수 함수.
import { slotOf, canTryOnProduct, productBrand } from '../catalog.js';
import { colorHarmony, COLOR_FAMILY, colourKo, articleKo, NEUTRALS } from '../outfit/colorRules.js';
import { PATTERN_KO, FIT_KO, CATEGORY_KO, BRAND_UNKNOWN } from './photoAnalysis.js';

/** 비슷한 종류 묶음 */
const TYPE_GROUP = {
  Tshirts: 'tee', Tops: 'tee',
  Shirts: 'shirt',
  Sweatshirts: 'knit', Sweaters: 'knit',
  Jackets: 'jacket', 'Rain Jacket': 'jacket', Blazers: 'jacket',
  Jeans: 'pants', Trousers: 'pants', 'Track Pants': 'pants',
  Shorts: 'short', Capris: 'short',
  'Casual Shoes': 'sneaker', 'Sports Shoes': 'sneaker',
  'Formal Shoes': 'dress', Flats: 'dress', Heels: 'dress',
  Sandals: 'sandal', 'Sports Sandals': 'sandal',
};
const STYLE_FIT = { wide: ['oversized', 'semi-over'], oversized: ['oversized', 'semi-over'], 'semi-over': ['semi-over', 'oversized'], slim: ['slim'], regular: ['regular'] };

const itemSlot = (item) => (item.category === 'outer' || item.category === 'top' ? 'top' : item.category);

/** 아이템 1개와 상품 1개의 비슷한 정도(점수, 클수록 비슷) */
export function similarity(item, p, { gender } = {}) {
  if (slotOf(p) !== itemSlot(item)) return -Infinity;
  let s = 0;
  if (item.category === p.category) s += 2;
  if (item.articleType && p.articleType === item.articleType) s += 3;
  else if (item.articleType && TYPE_GROUP[item.articleType] && TYPE_GROUP[item.articleType] === TYPE_GROUP[p.articleType]) s += 1.5;
  if (item.color && p.baseColour === item.color) s += 3;
  else if (item.color && COLOR_FAMILY[item.color] && COLOR_FAMILY[item.color] === COLOR_FAMILY[p.baseColour]) s += 1.5;
  else if (item.color && NEUTRALS.has(item.color) && NEUTRALS.has(p.baseColour)) s += 0.3;
  else if (item.color && colorHarmony(item.color, p.baseColour).kind === 'clash') s -= 1;
  if (item.style && (p.styleTags ?? []).includes(item.style)) s += 1;
  if (item.fit && STYLE_FIT[item.fit]?.includes(p.fitType)) s += 0.7;
  if (item.brand && item.brand !== BRAND_UNKNOWN && productBrand(p).toLowerCase() === item.brand.toLowerCase()) s += 2;
  if (gender && (p.gender === gender || p.gender === 'unisex')) s += 0.5;
  return s;
}

const FIT_ORDER = { fit: 0, loose: 1, undefined: 2, tight: 3 };

/** 비슷한 상품 상위 n개. 점수가 같으면 내 체형에 잘 맞는 것 먼저 */
export function similarProducts(item, products, { badges = new Map(), gender, limit = 8 } = {}) {
  return products
    .map((p) => ({ p, score: similarity(item, p, { gender }) }))
    .filter((x) => Number.isFinite(x.score) && x.score > 0)
    .sort((a, b) => b.score - a.score || FIT_ORDER[badges.get(a.p.id)?.status] - FIT_ORDER[badges.get(b.p.id)?.status] || (a.p.id < b.p.id ? -1 : 1))
    .slice(0, limit)
    .map((x) => x.p);
}

/** 검색어: (확인된 브랜드) + 색 + (무늬) + (핏) + 종류  예: "네이비 스트라이프 셔츠" */
export function searchQuery(item) {
  const words = [];
  if (item.brand && item.brand !== BRAND_UNKNOWN) words.push(item.brand);
  if (item.color) words.push(colourKo(item.color));
  if (item.pattern && !['solid', 'other', 'denim'].includes(item.pattern)) words.push(PATTERN_KO[item.pattern]);
  if (item.fit && FIT_KO[item.fit] && item.fit !== 'regular') words.push(FIT_KO[item.fit]);
  words.push(articleKo(item.articleType) || CATEGORY_KO[item.category] || '옷');
  return words.filter(Boolean).join(' ');
}

/** 구매처 검색 링크(링크만 만듦. 사이트를 가져오거나 수집하지 않음) */
export function shopLinks(item) {
  const q = encodeURIComponent(searchQuery(item));
  return [
    { id: 'musinsa', label: '무신사', href: `https://www.musinsa.com/search/goods?keyword=${q}` },
    { id: 'naver', label: '네이버쇼핑', href: `https://search.shopping.naver.com/search/all?query=${q}` },
    { id: 'coupang', label: '쿠팡', href: `https://www.coupang.com/np/search?q=${q}` },
  ];
}

/**
 * '이 조합 입어보기': 아이템마다 비슷한 상품 중 3D로 입어볼 수 있는 첫 상품을 슬롯에.
 * 같은 슬롯이 여러 아이템이면(아우터+티셔츠) 앞의 것만. 결과: { top?: product, bottom?: product, shoes?: product }
 */
export function tryOnSelection(results) {
  const out = {};
  for (const r of results) {
    const slot = itemSlot(r.item);
    if (out[slot]) continue;
    const p = r.matches.find(canTryOnProduct);
    if (p) out[slot] = p;
  }
  return out;
}

/** 직접 고르기(AI 없을 때): 종류·색 → 검색용 아이템 */
export function manualItem({ category, color, articleType = '' }) {
  return { category, articleType, color, pattern: 'solid', fit: 'unknown', style: '', logoText: '', brand: BRAND_UNKNOWN, brandConfidence: 'low' };
}

/** 직접 고르기에 보여 줄 대표 색(데이터셋에 많은 순) */
export const MANUAL_COLORS = ['Black', 'White', 'Grey', 'Navy Blue', 'Blue', 'Beige', 'Brown', 'Red', 'Green', 'Pink', 'Purple', 'Yellow'];
export const MANUAL_CATEGORIES = [
  { id: 'top', label: '상의' },
  { id: 'outer', label: '아우터' },
  { id: 'bottom', label: '하의' },
  { id: 'shoes', label: '신발' },
];
