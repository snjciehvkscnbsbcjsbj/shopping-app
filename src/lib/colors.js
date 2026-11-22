// 상품 대표 색상(한글/영문 이름) → 천 색 hex, 음영용 밝기 조절.

const NAMED = {
  화이트: '#f6f7f8', 흰색: '#f6f7f8', white: '#f6f7f8',
  아이보리: '#efe8d8', ivory: '#efe8d8', 크림: '#f1e9d6',
  블랙: '#2a2b2f', 검정: '#2a2b2f', black: '#2a2b2f',
  그레이: '#9ca1a8', 회색: '#9ca1a8', gray: '#9ca1a8', grey: '#9ca1a8', 멜란지: '#b4b6b9',
  차콜: '#4a4e55', charcoal: '#4a4e55',
  네이비: '#26324b', navy: '#26324b',
  블루: '#3e6db3', 파랑: '#3e6db3', blue: '#3e6db3',
  스카이블루: '#9dc3e4', 하늘색: '#9dc3e4', skyblue: '#9dc3e4',
  베이지: '#d6c4a4', beige: '#d6c4a4',
  브라운: '#76513a', 갈색: '#76513a', brown: '#76513a',
  카키: '#6c6b47', khaki: '#6c6b47', 올리브: '#66703f', olive: '#66703f',
  그린: '#3f7552', 초록: '#3f7552', green: '#3f7552', 민트: '#a7d9c6', mint: '#a7d9c6',
  레드: '#b53a3a', 빨강: '#b53a3a', red: '#b53a3a', 버건디: '#6e2433', burgundy: '#6e2433',
  핑크: '#e6a7b7', pink: '#e6a7b7',
  옐로우: '#e6c34f', 노랑: '#e6c34f', yellow: '#e6c34f',
  오렌지: '#dd823f', orange: '#dd823f',
  퍼플: '#755aa3', 보라: '#755aa3', purple: '#755aa3', 라벤더: '#bcaedb',
};

export const DEFAULT_GARMENT_COLOR = '#9ca1a8';

/** 상품의 천 색: colorHex가 있으면 우선, 없으면 color 이름으로 찾음 */
export function garmentColor(product) {
  if (product?.colorHex && /^#[0-9a-f]{6}$/i.test(product.colorHex)) return product.colorHex;
  const name = (product?.color ?? '').replace(/\s/g, '').toLowerCase();
  return NAMED[name] ?? DEFAULT_GARMENT_COLOR;
}

/** 색 이름 → hex (모르는 이름이면 빈 문자열). 상품 등록 시 colorHex 초기값 */
export function colorHexOf(name) {
  return NAMED[String(name ?? '').replace(/\s/g, '').toLowerCase()] ?? '';
}

const toRgb =(hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

/** amount > 0 이면 흰색 쪽으로, < 0 이면 검정 쪽으로 섞음 (-1 ~ 1) */
export function shade(hex, amount) {
  const target = amount >= 0 ? 255 : 0;
  return toHex(toRgb(hex).map((v) => v + (target - v) * Math.abs(amount)));
}

/** 밝은 천(흰색 등)인지: 윤곽선·주름 대비를 조절할 때 사용 */
export function isLight(hex) {
  const [r, g, b] = toRgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 200;
}
