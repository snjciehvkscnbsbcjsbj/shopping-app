// 상품 페이지에서 읽은 원자료(raw) → 등록 화면에 띄울 초안(draft).
// raw는 북마클릿(브라우저에서 사용자가 연 페이지)이나 htmlExtract(링크 1개 불러오기)가 만든 같은 모양:
//   { url, title, meta: {name: content}, jsonLd: [obj], appData: [obj], breadcrumbs: [text],
//     tables: [[[cell]]], images: [{src, alt, width, height}],
//     colorHints?: {selected: [text], labeled: [text], listed: [text]}, sizeHints?: [text] }
// 쇼핑몰마다 구조가 달라서 JSON-LD → meta → 앱 내부 데이터 → 글자 순서로 넓게 찾음.
import { pickSizeTable } from './sizeTable.js';
import { guessColor, guessFitType, guessShoulderStructure, guessStyleTags } from './estimate.js';
import { colorHexOf } from '../colors.js';

export const SIZE_CHART_STATUS = {
  text: '글자로 읽음',
  image: '이미지라 AI 필요',
  none: '없음',
};

// [정규식, 대분류, 세부] — 위에서부터 먼저 걸리는 것
const CATEGORY_RULES = [
  [/맨투맨|스웨트|sweat\s*shirt|crewneck/i, 'top', '맨투맨/스웨트셔츠'],
  [/후드|hoodie|hood/i, 'top', '후드 티셔츠'],
  [/니트|스웨터|knit|sweater/i, 'top', '니트/스웨터'],
  [/(?<!티)셔츠|블라우스|blouse|(?<![t-])shirt/i, 'top', '셔츠/블라우스'],
  [/반소매|반팔|short\s*sleeve/i, 'top', '반소매 티셔츠'],
  [/긴소매|긴팔|long\s*sleeve/i, 'top', '긴소매 티셔츠'],
  [/데님\s*팬츠|청바지|denim|jeans/i, 'bottom', '데님 팬츠'],
  [/슬랙스|슈트\s*팬츠|slacks|trousers/i, 'bottom', '코튼 팬츠/슬랙스'],
  [/코튼\s*팬츠|치노|면바지|chino|cotton\s*pants/i, 'bottom', '코튼 팬츠/슬랙스'],
  [/트레이닝|조거|jogger|track\s*pants/i, 'bottom', '트레이닝/조거 팬츠'],
  [/숏\s*팬츠|반바지|shorts/i, 'bottom', '숏 팬츠'],
  [/스니커즈|운동화|sneakers?/i, 'shoes', '스니커즈'],
  [/로퍼|구두|부츠|샌들|슬리퍼|loafer|boots?|sandal/i, 'shoes', '구두/부츠/샌들'],
  [/재킷|자켓|코트|점퍼|블레이저|패딩|가디건|jacket|coat|blazer|cardigan/i, 'outer', '아우터'],
  [/팬츠|바지|pants/i, 'bottom', '팬츠'],
  [/티셔츠|t-shirt|tee/i, 'top', '티셔츠'],
];

const asArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const clean = (s) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

/** JSON-LD 안의 Product 객체들(@graph 포함) */
function ldProducts(jsonLd) {
  const out = [];
  const visit = (o) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(visit);
    const types = asArray(o['@type']).map(String);
    if (types.some((t) => /product/i.test(t))) out.push(o);
    if (o['@graph']) visit(o['@graph']);
  };
  asArray(jsonLd).forEach(visit);
  return out;
}

function ldBreadcrumbs(jsonLd) {
  const out = [];
  const visit = (o) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(visit);
    if (asArray(o['@type']).some((t) => /breadcrumb/i.test(t))) {
      for (const it of asArray(o.itemListElement)) out.push(clean(it?.name ?? it?.item?.name));
    }
    if (o['@graph']) visit(o['@graph']);
  };
  asArray(jsonLd).forEach(visit);
  return out.filter(Boolean);
}

/** 앱 내부 데이터(__NEXT_DATA__ 등)에서 키 이름으로 첫 값 찾기. 깊이·개수 제한 */
export function findKey(root, keys, { maxDepth = 9, accept = (v) => v != null && v !== '' } = {}) {
  const wanted = new Set(keys.map((k) => k.toLowerCase()));
  const stack = [[root, 0]];
  let visited = 0;
  while (stack.length && visited < 50000) {
    const [o, d] = stack.shift();
    visited++;
    if (!o || typeof o !== 'object' || d > maxDepth) continue;
    for (const [k, v] of Object.entries(o)) {
      if (wanted.has(k.toLowerCase()) && (typeof v !== 'object' || v === null) && accept(v)) return v;
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') stack.push([v, d + 1]);
  }
  return undefined;
}

function firstOf(...values) {
  for (const v of values) {
    const c = clean(v);
    if (c) return c;
  }
  return '';
}

function priceOf(raw, product) {
  const offers = asArray(product?.offers).flatMap((o) => (o?.offers ? asArray(o.offers) : [o]));
  const candidates = [
    ...offers.map((o) => o?.price ?? o?.lowPrice),
    raw.meta?.['product:price:amount'],
    raw.meta?.['og:price:amount'],
    ...asArray(raw.appData).map((d) =>
      findKey(d, ['salePrice', 'finalPrice', 'sellPrice', 'discountPrice', 'price', 'normalPrice'], {
        accept: (v) => Number(String(v).replace(/[^\d.]/g, '')) >= 1000,
      }),
    ),
  ];
  for (const c of candidates) {
    const n = Math.round(Number(String(c ?? '').replace(/[^\d.]/g, '')));
    if (Number.isFinite(n) && n >= 100) return n;
  }
  return null;
}

/** 상품명 끝의 쇼핑몰 꼬리표 제거 ("… - 사이즈 & 후기 | 무신사") */
export function cleanProductName(name) {
  return clean(name)
    .replace(/\s*[|｜]\s*[^|｜]{1,30}$/, '')
    .replace(/\s*-\s*(사이즈\s*&?\s*후기|상품상세|상세정보).*$/, '')
    .trim();
}

export function shopOf(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (/musinsa\.com$/.test(host)) return '무신사';
    if (/29cm\.co\.kr$/.test(host)) return '29CM';
    if (/zigzag\.kr$/.test(host)) return '지그재그';
    if (/a-bly\.com$/.test(host)) return '에이블리';
    if (/coupang\.com$/.test(host)) return '쿠팡';
    return host;
  } catch {
    return '';
  }
}

/** 상품 번호: URL의 /products/123, /goods/123, ?goodsNo=123 등 */
export function productNoOf(url) {
  const m = String(url ?? '').match(/\/(?:products?|goods|catalog\/products)\/(\d{3,})|[?&](?:goodsNo|productNo|product_no|id)=(\d{3,})/i);
  return m ? m[1] ?? m[2] : null;
}

/** 대분류(top/bottom/shoes/outer) + 세부. 카테고리 경로(구체적인 뒤쪽 조각부터)를 상품명보다 먼저 봄 */
export function classify(categoryTexts, name) {
  for (const part of [...[...categoryTexts].reverse(), name]) {
    if (!part) continue;
    for (const [re, category, subCategory] of CATEGORY_RULES) if (re.test(part)) return { category, subCategory };
  }
  return { category: null, subCategory: '' };
}

const SIZE_IMAGE = /size|사이즈|실측|치수|measure|chart|spec/i;

/** raw → draft */
export function normalizeImport(raw) {
  const url = clean(raw?.url);
  const product = ldProducts(raw?.jsonLd)[0] ?? {};
  const meta = raw?.meta ?? {};
  const appData = asArray(raw?.appData);

  const name = cleanProductName(
    firstOf(
      product.name,
      ...appData.map((d) => findKey(d, ['goodsNm', 'goodsName', 'productName', 'itemName'])),
      meta['og:title'],
      raw?.title,
    ),
  );
  const brand = firstOf(
    typeof product.brand === 'string' ? product.brand : product.brand?.name,
    meta['product:brand'],
    meta['og:brand'],
    ...appData.map((d) => findKey(d, ['brandName', 'brandNm', 'brandNameKor', 'brandKor', 'brand'])),
  );
  const price = priceOf(raw ?? {}, product);

  const categoryTexts = [
    ...asArray(raw?.breadcrumbs),
    ...ldBreadcrumbs(raw?.jsonLd),
    ...asArray(product.category).map(clean),
    ...appData.flatMap((d) =>
      ['categoryDepth1Name', 'categoryDepth2Name', 'categoryDepth3Name', 'category1Name', 'category2Name', 'categoryName', 'itemCategoryName']
        .map((k) => clean(findKey(d, [k])))
        .filter(Boolean),
    ),
  ]
    .map(clean)
    .filter((t) => t && t.length < 40);
  const { category, subCategory } = classify(categoryTexts, name);

  // 색상: 페이지에서 선택된 색상 옵션 → '컬러: …' 글자 → 상품 정보의 색 → 상품명 → 색상 목록 첫 번째
  const hints = raw?.colorHints ?? {};
  const guessedColor = guessColor(
    [
      ...asArray(hints.selected),
      ...asArray(hints.labeled),
      clean(product.color),
      clean(appData.map((d) => findKey(d, ['colorName', 'optionColor', 'color'])).find(Boolean)),
      name,
      ...asArray(hints.listed),
    ]
      .map(clean)
      .filter(Boolean),
  );
  // 표준 색 이름으로 못 바꾸면 선택된 옵션 글자 그대로(색 코드는 사람이 고르도록 비워 둠)
  const color = guessedColor || clean([...asArray(hints.selected), ...asArray(hints.labeled)][0] ?? '').slice(0, 20);

  // 실측표: 글자 표 먼저(상의·하의), 없으면 실측표로 보이는 이미지
  const kind = category === 'bottom' ? 'bottom' : 'top';
  const text = category === 'shoes' ? null : pickSizeTable(raw?.tables, kind, { sizeHints: asArray(raw?.sizeHints).map(clean).filter(Boolean) });
  const images = asArray(raw?.images).filter((im) => /^https:\/\//.test(im?.src ?? ''));
  const chartImages = images.filter((im) => SIZE_IMAGE.test(`${im.alt ?? ''} ${im.src}`)).map((im) => im.src);
  const otherImages = images.filter((im) => !chartImages.includes(im.src) && (im.width ?? 0) >= 400).map((im) => im.src);

  let sizeChart;
  if (text && text.sizes.length) {
    sizeChart = { status: 'text', rows: text.raw, fields: text.fields, ...(text.labelsFrom === 'none' ? { labelsGuessed: true } : {}) };
  } else if (chartImages.length) {
    sizeChart = { status: 'image', imageUrls: chartImages.slice(0, 5) };
  } else {
    sizeChart = { status: 'none' };
  }

  const shop = shopOf(url);
  return {
    url,
    shop,
    productNo: productNoOf(url) ?? clean(product.sku ?? product.productID ?? '') ?? null,
    name,
    brand,
    price,
    color,
    colorHex: colorHexOf(color),
    category,
    subCategory,
    fitType: category === 'top' || category === 'outer' ? guessFitType(name) : undefined,
    shoulderStructure: category === 'top' || category === 'outer' ? guessShoulderStructure(name, subCategory) : undefined,
    styleTags: guessStyleTags(name, subCategory),
    sizes: text?.sizes ?? [],
    sizeChart,
    candidateImages: otherImages.slice(0, 30),
  };
}
