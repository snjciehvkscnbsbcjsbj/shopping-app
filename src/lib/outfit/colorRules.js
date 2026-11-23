// 색·상황(usage)·계절 조화 규칙. 코디 추천과 사진 검색이 같이 씀. 순수 함수.
import { COLOURS, USAGE_KO, SEASON_KO, ARTICLE_TYPES } from '../datasetCatalog/convert.js';

/** 무채색·기본색: 어떤 색과도 무난 */
export const NEUTRALS = new Set([
  'Black', 'White', 'Off White', 'Cream', 'Grey', 'Grey Melange', 'Charcoal', 'Silver', 'Steel',
  'Navy Blue', 'Beige', 'Khaki', 'Taupe', 'Tan', 'Nude', 'Skin', 'Mushroom Brown', 'Metallic',
]);

/** 색 계열(같은 계열이면 톤온톤) */
export const COLOR_FAMILY = {
  Blue: 'blue', 'Navy Blue': 'blue', 'Turquoise Blue': 'blue', Teal: 'blue',
  Green: 'green', 'Sea Green': 'green', 'Lime Green': 'green', 'Fluorescent Green': 'green', Olive: 'green',
  Brown: 'earth', 'Coffee Brown': 'earth', Tan: 'earth', Beige: 'earth', Khaki: 'earth', Taupe: 'earth', Nude: 'earth', Skin: 'earth',
  'Mushroom Brown': 'earth', Rust: 'earth', Copper: 'earth', Bronze: 'earth', Cream: 'earth', 'Off White': 'earth',
  Red: 'red', Maroon: 'red', Burgundy: 'red', Magenta: 'red', Rose: 'red',
  Pink: 'pink', Peach: 'pink', Mauve: 'pink',
  Purple: 'purple', Lavender: 'purple',
  Yellow: 'yellow', Mustard: 'yellow', Gold: 'yellow',
  Orange: 'orange',
  Black: 'mono', White: 'mono', Grey: 'mono', 'Grey Melange': 'mono', Charcoal: 'mono', Silver: 'mono', Steel: 'mono', Metallic: 'mono',
};

/** 서로 부딪히는 계열 */
const clashKey = (a, b) => [a, b].sort().join('|');
const CLASH = new Set([['red', 'green'], ['green', 'pink'], ['orange', 'pink'], ['orange', 'purple'], ['purple', 'yellow'], ['red', 'orange'], ['red', 'pink'], ['green', 'purple']].map(([a, b]) => clashKey(a, b)));

/** 데님(청바지)은 파란색이어도 기본색처럼 다룸 */
export function effectiveColour(p) {
  const c = p?.baseColour;
  if (p?.articleType === 'Jeans' && ['Blue', 'Navy Blue'].includes(c)) return 'Denim';
  return c;
}

const isNeutral = (c) => c === 'Denim' || NEUTRALS.has(c);

/** 두 색의 조화 0~1 과 종류(neutral/tonal/same/contrast/clash) */
export function colorHarmony(a, b) {
  if (!a || !b) return { score: 0.5, kind: 'unknown' };
  if (a === 'Multi' || b === 'Multi') return { score: isNeutral(a) || isNeutral(b) ? 0.7 : 0.4, kind: 'multi' };
  const na = isNeutral(a);
  const nb = isNeutral(b);
  if (na && nb) {
    if (a === b) return { score: 0.75, kind: 'same' }; // 올블랙·올화이트
    if ((a === 'Black' && b === 'Navy Blue') || (a === 'Navy Blue' && b === 'Black')) return { score: 0.55, kind: 'neutral' };
    return { score: 0.85, kind: 'neutral' };
  }
  if (na || nb) return { score: 0.92, kind: 'accent' }; // 포인트 색 + 기본색
  if (a === b) return { score: 0.45, kind: 'same' };
  const fa = COLOR_FAMILY[a];
  const fb = COLOR_FAMILY[b];
  if (fa && fa === fb) return { score: 0.65, kind: 'tonal' };
  if (fa && fb && CLASH.has(clashKey(fa, fb))) return { score: 0.12, kind: 'clash' };
  return { score: 0.35, kind: 'contrast' };
}

/** 상품의 실제 착용 상황. 신발·트레이닝 팬츠·블레이저는 종류로 정함 */
export function effectiveUsage(p) {
  switch (p?.articleType) {
    case 'Sports Shoes':
    case 'Track Pants':
      return 'Sports';
    case 'Formal Shoes':
    case 'Blazers':
      return 'Formal';
    case 'Heels':
      return 'Smart Casual';
    case 'Casual Shoes':
    case 'Flats':
    case 'Sandals':
    case 'Sports Sandals':
      return 'Casual';
    default:
      return p?.usage ?? 'Casual';
  }
}

const USAGE_COMPAT = {
  'Casual|Casual': 1, 'Formal|Formal': 1, 'Sports|Sports': 1, 'Smart Casual|Smart Casual': 1,
  'Casual|Smart Casual': 0.8, 'Formal|Smart Casual': 0.8, 'Casual|Sports': 0.6,
  'Casual|Formal': 0.4, 'Smart Casual|Sports': 0.3, 'Formal|Sports': 0.05,
};
export function usageMatch(a, b) {
  return USAGE_COMPAT[[a, b].sort().join('|')] ?? 0.5;
}

const SEASON_COMPAT = {
  'Summer|Summer': 1, 'Winter|Winter': 1, 'Fall|Fall': 1, 'Spring|Spring': 1,
  'Spring|Summer': 0.8, 'Fall|Winter': 0.8, 'Fall|Spring': 0.8, 'Fall|Summer': 0.6, 'Spring|Winter': 0.5, 'Summer|Winter': 0.1,
};
export function seasonMatch(a, b) {
  if (!a || !b) return 0.6;
  return SEASON_COMPAT[[a, b].sort().join('|')] ?? 0.6;
}

const WARM_TOPS = new Set(['Sweaters', 'Sweatshirts', 'Jackets', 'Blazers']);
const SUMMER_ITEMS = new Set(['Shorts', 'Sandals', 'Sports Sandals', 'Capris']);
const FORMAL_TOPS = new Set(['Blazers']);

/** 종류끼리 어색한 조합 감점(0~1 배수) */
export function articlePenalty(a, b) {
  const ta = a?.articleType;
  const tb = b?.articleType;
  const has = (x, set) => set.has(x);
  if ((has(ta, WARM_TOPS) && has(tb, SUMMER_ITEMS)) || (has(tb, WARM_TOPS) && has(ta, SUMMER_ITEMS))) return 0.55;
  if ((has(ta, FORMAL_TOPS) && ['Track Pants', 'Shorts', 'Sports Sandals'].includes(tb)) || (has(tb, FORMAL_TOPS) && ['Track Pants', 'Shorts', 'Sports Sandals'].includes(ta))) return 0.3;
  if ((ta === 'Track Pants' && ['Formal Shoes', 'Heels'].includes(tb)) || (tb === 'Track Pants' && ['Formal Shoes', 'Heels'].includes(ta))) return 0.3;
  return 1;
}

/** 두 상품의 어울림 0~1 과 구성 요소 */
export function pairScore(a, b) {
  const color = colorHarmony(effectiveColour(a), effectiveColour(b));
  const usage = usageMatch(effectiveUsage(a), effectiveUsage(b));
  const season = seasonMatch(a?.season, b?.season);
  const score = (0.45 * color.score + 0.3 * usage + 0.25 * season) * articlePenalty(a, b);
  return { score, color, usage, season };
}

export const colourKo = (c) => (c === 'Denim' ? '데님' : COLOURS[c]?.[0] ?? '');
export const usageKo = (u) => USAGE_KO[u] ?? '';
export const seasonKo = (s) => SEASON_KO[s] ?? '';
export const articleKo = (t) => ARTICLE_TYPES[t]?.ko ?? '';

/** 한글 조사: josa('그린', '와/과') → '그린과', josa('블루', '로/으로') → '블루로' */
export function josa(word, pair) {
  const w = String(word ?? '');
  const [noFinal, withFinal] = pair.split('/');
  const code = w.charCodeAt(w.length - 1) - 0xac00;
  if (!(code >= 0 && code <= 11171)) return w + noFinal;
  const final = code % 28;
  if (pair === '로/으로') return w + (final === 0 || final === 8 ? noFinal : withFinal); // ㄹ 받침은 '로'
  return w + (final === 0 ? noFinal : withFinal);
}
