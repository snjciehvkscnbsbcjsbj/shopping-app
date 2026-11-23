// 등록 화면의 초안(draft, 사람이 고친 값 포함) → data/products.json의 상품 1개.
import { TOP_FIELDS, BOTTOM_FIELDS, parseNumber, isFitReadyTop } from './sizeTable.js';
import { colorHexOf } from '../colors.js';
import { shopOf, productNoOf } from './normalize.js';

export const CATEGORIES = {
  top: '상의',
  outer: '아우터',
  bottom: '하의',
  shoes: '신발',
};

const SHOP_SLUG = { 무신사: 'musinsa', '29CM': '29cm', 지그재그: 'zigzag', 에이블리: 'ably', 쿠팡: 'coupang' };

function hash(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h.toString(36);
}

export function productIdOf(draft) {
  const shop = SHOP_SLUG[draft.shop || shopOf(draft.url)] ?? 'shop';
  return `collected-${shop}-${draft.productNo || productNoOf(draft.url) || hash(draft.url || draft.name)}`;
}

export function fieldsFor(category) {
  if (category === 'top' || category === 'outer') return TOP_FIELDS;
  if (category === 'bottom') return BOTTOM_FIELDS;
  return [];
}

function cleanMeasurements(m, fields) {
  if (!fields.length || !m) return undefined;
  const out = Object.fromEntries(fields.map((f) => [f, parseNumber(m[f])]));
  return Object.values(out).some((v) => v != null) ? out : undefined;
}

/** 검증 오류 목록(빈 배열이면 저장 가능) */
export function validateDraft(draft) {
  const errors = [];
  if (!String(draft?.name ?? '').trim()) errors.push('상품명이 비었습니다.');
  if (!CATEGORIES[draft?.category]) errors.push('카테고리(상의/아우터/하의/신발)를 골라 주세요.');
  if (!/^https?:\/\//.test(draft?.url ?? '')) errors.push('상품 링크는 http(s) 주소여야 합니다.');
  if (draft?.price != null && draft.price !== '' && !(Number(draft.price) >= 0)) errors.push('가격은 숫자로 넣어 주세요.');
  const labels = (draft?.sizes ?? []).map((s) => String(s.label ?? '').trim());
  if (labels.some((l) => !l)) errors.push('사이즈 이름이 빈 줄이 있습니다.');
  if (new Set(labels).size !== labels.length) errors.push('같은 사이즈 이름이 두 번 있습니다.');
  return errors;
}

/**
 * 북마클릿으로 불러온 초안을 사람 확인 없이 바로 저장해도 되는지.
 * - 상의(아우터 포함): 상품명·가격·사이즈 이름, 그리고 모든 사이즈에 어깨너비·가슴단면·총장·소매길이
 * - 하의·신발: 상품명·브랜드·가격·색상 (실측은 보지 않음)
 * 빠진 항목은 missing에 담아 편집 화면 안내에 씀.
 */
export function autoSaveCheck(draft) {
  const missing = [];
  const filled = (v) => String(v ?? '').trim() !== '';
  if (!filled(draft?.name)) missing.push('상품명');
  if (!filled(draft?.price) || !(Number(draft.price) >= 0)) missing.push('가격');
  if (draft?.category === 'top' || draft?.category === 'outer') {
    const sizes = draft.sizes ?? [];
    if (!sizes.length || draft.sizeChart?.labelsGuessed || sizes.some((s) => !filled(s.label))) missing.push('사이즈 이름');
    const ready = (s) => isFitReadyTop(Object.fromEntries(TOP_FIELDS.map((f) => [f, parseNumber(s.measurements?.[f])])));
    if (!sizes.length || !sizes.every(ready)) missing.push('실측(어깨너비·가슴단면·총장·소매길이)');
  } else if (draft?.category === 'bottom' || draft?.category === 'shoes') {
    if (!filled(draft.brand)) missing.push('브랜드');
    if (!filled(draft.color)) missing.push('색상');
  } else {
    missing.push('카테고리');
  }
  const ok = !missing.length && !validateDraft(draft).length;
  return { ok, missing };
}

/** 초안 → 상품. now는 테스트용으로 주입 가능 */
export function draftToProduct(draft, { now = new Date() } = {}) {
  const fields = fieldsFor(draft.category);
  const isTop = draft.category === 'top' || draft.category === 'outer';
  const sizes = (draft.sizes ?? []).map((s) => {
    const measurements = cleanMeasurements(s.measurements, fields);
    return { label: String(s.label).trim(), ...(measurements ? { measurements } : {}), stock: { status: 'unknown', quantity: null } };
  });
  const fitReady = isTop && sizes.some((s) => isFitReadyTop(s.measurements));
  const status = draft.sizeChart?.status ?? 'none';
  const price = draft.price === '' || draft.price == null ? null : Math.round(Number(draft.price));
  const color = String(draft.color ?? '').trim();
  const colorHex = /^#[0-9a-f]{6}$/i.test(draft.colorHex ?? '') ? draft.colorHex.toLowerCase() : colorHexOf(color);

  const product = {
    id: draft.id || productIdOf(draft),
    source: 'collected',
    shop: draft.shop || shopOf(draft.url),
    link: draft.url,
    display: { name: String(draft.name).trim(), brand: String(draft.brand ?? '').trim(), ...(price != null ? { price } : {}) },
    category: draft.category,
    subCategory: draft.subCategory || '',
    gender: draft.gender || 'unisex',
    color,
    ...(colorHex ? { colorHex } : {}),
    ...(isTop ? { fitType: draft.fitType || 'regular', shoulderStructure: draft.shoulderStructure || 'soft' } : {}),
    styleTags: draft.styleTags?.length ? draft.styleTags : ['캐주얼'],
    sizes: sizes.length ? sizes : [{ label: 'FREE', stock: { status: 'unknown', quantity: null } }],
    sizeChart: {
      status,
      source: draft.sizeChart?.source ?? (status === 'text' ? 'text' : status === 'image' && draft.sizeChart?.model ? 'vision' : 'none'),
      ...(draft.sizeChart?.imageUrls?.length ? { imageUrl: draft.sizeChart.imageUrls[0] } : {}),
      ...(draft.sizeChart?.model ? { model: draft.sizeChart.model, extractedAt: draft.sizeChart.extractedAt } : {}),
      verified: Boolean(draft.verified),
    },
    fitReady,
    collectedAt: now.toISOString(),
    tryon: {},
  };
  return product;
}

/** 카탈로그에 넣기: 같은 id가 있으면 교체, 없으면 뒤에 추가 */
export function upsertProduct(catalog, product, { now = new Date() } = {}) {
  const products = [...(catalog.products ?? [])];
  const i = products.findIndex((p) => p.id === product.id);
  if (i >= 0) products[i] = product;
  else products.push(product);
  return { ...catalog, updatedAt: now.toISOString(), products, replaced: i >= 0 };
}
