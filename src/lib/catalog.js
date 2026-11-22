// 카탈로그 상품 공통 읽기 도우미. 상품 출처(sample/naver/collected)마다 필드 위치가 달라서 여기서 맞춤.
import { isFitReadyTop } from './productImport/sizeTable.js';

export function productName(p) {
  return p?.display?.name ?? p?.naver?.title?.replace(/<[^>]+>/g, '') ?? p?.id ?? '';
}

export function productLink(p) {
  return p?.link ?? p?.naver?.link ?? '';
}

export function productBrand(p) {
  return p?.display?.brand ?? p?.naver?.brand ?? '';
}

export const isTopLike = (p) => p?.category === 'top' || p?.category === 'outer';

/** 핏 예측 대상: 상의 중 사이즈 실측(가슴단면 포함)이 있는 것 */
export function hasFitMeasurements(p) {
  return isTopLike(p) && (p.sizes ?? []).some((s) => isFitReadyTop(s.measurements));
}

/** 코디 추천용 목록: 하의·신발 */
export function coordinateItems(catalog, category) {
  return (catalog?.products ?? []).filter((p) => p.category === category);
}
