// 카탈로그 상품 공통 읽기 도우미. 상품 출처(sample/naver/collected)마다 필드 위치가 달라서 여기서 맞춤.
import { isFitReadyTop } from './productImport/sizeTable.js';
import { hasBottomMeasurements } from './fitPredict.js';

export function productName(p) {
  return p?.display?.name ?? p?.naver?.title?.replace(/<[^>]+>/g, '') ?? p?.id ?? '';
}

const PLACEHOLDER = /^https?:\/\/(www\.)?example\.com\//;

/** 구매 링크. 샘플 상품의 example.com 자리표시 주소는 빈 값 */
export function productLink(p) {
  const href = p?.link ?? p?.naver?.link ?? '';
  return PLACEHOLDER.test(href) ? '' : href;
}

export function productBrand(p) {
  return p?.display?.brand ?? p?.naver?.brand ?? '';
}

export const isTopLike = (p) => p?.category === 'top' || p?.category === 'outer';

/** 핏 예측 대상: 상의 중 사이즈 실측(가슴단면 포함)이 있는 것 */
export function hasFitMeasurements(p) {
  return isTopLike(p) && (p.sizes ?? []).some((s) => isFitReadyTop(s.measurements));
}

/** 상품 이미지 주소. 샘플 상품의 example.com 자리표시 주소는 실제 이미지가 없으므로 빈 값 */
export function productImage(p) {
  const src = p?.image ?? p?.naver?.image ?? '';
  return PLACEHOLDER.test(src) ? '' : src;
}

export function productPrice(p) {
  const n = p?.display?.price ?? Number(p?.naver?.lprice);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const formatPrice = (n) => (n == null ? '' : `${n.toLocaleString('ko-KR')}원`);

/** 실측을 사람이 확인한 상품(상품 등록 도우미로 넣은 무신사 등) */
export const isVerifiedProduct = (p) => p?.source === 'collected';
/** 공개 데이터셋 상품(예시 가격·표준 실측) */
export const isDatasetProduct = (p) => p?.source === 'dataset';

/**
 * 상품 목록 = products.json(직접 등록·샘플) + catalog.json(공개 데이터셋).
 * 같은 id면 앞쪽(products.json)을 남기고, 실측 확인 상품 → 샘플 → 데이터셋 순으로 정렬.
 */
export function mergeCatalogs(...catalogs) {
  const seen = new Set();
  const products = [];
  for (const c of catalogs) {
    for (const p of c?.products ?? []) {
      if (!p?.id || seen.has(p.id)) continue;
      seen.add(p.id);
      products.push(p);
    }
  }
  const rank = (p) => (isVerifiedProduct(p) ? 0 : isDatasetProduct(p) ? 2 : 1);
  return { products: products.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([p]) => p) };
}

/** 코디 슬롯: 상의(아우터 포함)·하의·신발 */
export function slotOf(p) {
  if (isTopLike(p)) return 'top';
  if (p?.category === 'bottom') return 'bottom';
  if (p?.category === 'shoes') return 'shoes';
  return null;
}

/** 3D로 입어볼 수 있는지: 상의는 핏 예측 4항목, 하의는 허리·총장, 신발은 사이즈(mm) */
export function canTryOnProduct(p) {
  const slot = slotOf(p);
  if (slot === 'top') return hasFitMeasurements(p);
  if (slot === 'bottom') return (p.sizes ?? []).some((s) => hasBottomMeasurements(s.measurements));
  if (slot === 'shoes') return (p.sizes ?? []).some((s) => Number.isFinite(s.measurements?.lengthMm ?? Number.parseInt(s.label, 10)));
  return false;
}

/** 코디 추천용 목록: 하의·신발 */
export function coordinateItems(catalog, category) {
  return (catalog?.products ?? []).filter((p) => p.category === category);
}
