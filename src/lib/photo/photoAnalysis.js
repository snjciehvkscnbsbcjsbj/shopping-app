// 사진 속 옷 분석 결과(비전 모델 JSON) 정리. 서버(api/photo/analyze)와 예시 JSON 만들기가 같이 씀. 순수 함수.
// 사람 식별 금지: 모델에게 인물 추정을 하지 말라고 하고, 결과에는 정해진 필드만 남김(인물 이름이 들어갈 자리가 없음).
import { ARTICLE_TYPES, COLOURS } from '../datasetCatalog/convert.js';

export const PHOTO_CATEGORIES = ['top', 'outer', 'bottom', 'shoes'];
export const PATTERNS = ['solid', 'stripe', 'check', 'print', 'graphic', 'denim', 'other'];
export const FITS = ['slim', 'regular', 'semi-over', 'oversized', 'wide', 'unknown'];
export const STYLES = ['캐주얼', '스트릿', '스포티', '오피스', '미니멀'];
export const ARTICLE_LIST = Object.keys(ARTICLE_TYPES);
export const COLOUR_LIST = Object.keys(COLOURS);
export const BRAND_UNKNOWN = '확인 불가';
export const MAX_ITEMS = 6;

export const PATTERN_KO = { solid: '무지', stripe: '스트라이프', check: '체크', print: '프린트', graphic: '그래픽', denim: '데님', other: '기타' };
export const FIT_KO = { slim: '슬림', regular: '레귤러', 'semi-over': '세미오버', oversized: '오버사이즈', wide: '와이드', unknown: '' };
export const CATEGORY_KO = { top: '상의', outer: '아우터', bottom: '하의', shoes: '신발' };

export const PHOTO_PROMPT = `이 사진에 보이는 옷과 신발을 아이템별로 분석해 줘. 쇼핑몰에서 비슷한 상품을 찾는 데 쓸 거야.
중요: 사진 속 사람이 누구인지 절대 추정하거나 언급하지 마. 인물 이름, 직업, 유명인 여부를 답에 쓰지 마. 옷과 신발만 봐.
- category: "top"(티셔츠·셔츠·니트 등) | "outer"(재킷·블레이저·후드집업) | "bottom" | "shoes". 가방·모자·액세서리는 빼.
- articleType: 다음 중 하나 ${ARTICLE_LIST.join(', ')}. 맞는 게 없으면 가장 가까운 것.
- color: 주된 색 하나, 다음 중 하나 ${COLOUR_LIST.join(', ')}.
- pattern: ${PATTERNS.join(' | ')}
- fit: ${FITS.join(' | ')}
- style: ${STYLES.join(' | ')}
- logoText: 옷에 실제로 보이는 로고·글자(없으면 "").
- brand: 로고·글자가 크고 선명하게 읽혀서 브랜드를 확실히 알 수 있을 때만 브랜드 이름, 아니면 "". 작은 라벨·흐린 글자로 추측하지 마.
- brandConfidence: "high" | "medium" | "low"
- 옷이 보이지 않으면 items는 빈 배열.
JSON만 답해: {"items":[{"category":"top","articleType":"Tshirts","color":"Navy Blue","pattern":"solid","fit":"regular","style":"캐주얼","logoText":"","brand":"","brandConfidence":"low"}]}`;

const pick = (v, list, fallback) => {
  const s = String(v ?? '').trim();
  const hit = list.find((x) => x.toLowerCase() === s.toLowerCase());
  return hit ?? fallback;
};
const cleanText = (v, max) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** 종류에서 대분류 추정(모델이 category를 틀리게 줘도 종류를 우선) */
const categoryOfArticle = (t) => ARTICLE_TYPES[t]?.category ?? null;

/**
 * 모델 JSON → 정해진 필드만 남긴 아이템 목록.
 * 브랜드는 로고·글자가 보이고 확신도 high이며 글자에 브랜드 이름이 있을 때만, 아니면 '확인 불가'.
 */
export function normalizeAnalysis(json) {
  const raw = Array.isArray(json?.items) ? json.items : [];
  const items = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    const articleType = pick(it.articleType, ARTICLE_LIST, null);
    const category = categoryOfArticle(articleType) ?? pick(it.category, PHOTO_CATEGORIES, null);
    if (!category) continue;
    const logoText = cleanText(it.logoText, 40);
    const brandRaw = cleanText(it.brand, 30);
    const conf = pick(it.brandConfidence, ['high', 'medium', 'low'], 'low');
    // 브랜드: 확신 high + 보이는 글자에 브랜드 이름이 들어 있을 때만(작은 라벨을 지어내는 경우를 거름)
    const squash = (t) => t.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
    const brandKnown = Boolean(brandRaw && logoText && conf === 'high' && squash(logoText).includes(squash(brandRaw)));
    items.push({
      category,
      articleType: articleType ?? '',
      color: pick(it.color, COLOUR_LIST, ''),
      pattern: pick(it.pattern, PATTERNS, 'solid'),
      fit: pick(it.fit, FITS, 'unknown'),
      style: pick(it.style, STYLES, ''),
      logoText,
      brand: brandKnown ? brandRaw : BRAND_UNKNOWN,
      brandConfidence: brandKnown ? conf : 'low',
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return { items };
}
