// 공개 데이터셋(Fashion Product Images, Myntra, MIT) 한 줄 → 앱 상품(products.json과 같은 모양).
// 데이터셋에는 가격·실측이 없으므로 '예시 가격'과 '표준 실측(추정)'을 id 기반으로 고정 생성함
// (다시 실행해도 같은 값). 순수 함수만 있음.

export const DATASET_SOURCE_LABEL = '상품 이미지·정보: Fashion Product Images Dataset (Myntra, MIT License)';
export const PRICE_LABEL = '예시 가격';
export const MEASURE_LABEL = '표준 실측(추정)';

/** 문자열 → 32비트 해시 (FNV-1a). 같은 입력이면 항상 같은 값 */
export function hash32(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h >>> 0;
}

/** 고정 시드 난수 (mulberry32). 0 이상 1 미만 */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** id + 용도(salt) → 0 이상 1 미만의 고정 값 */
export const idUnit = (id, salt) => seededRandom(hash32(`${salt}:${id}`))();

// ── 가져올 종류 ────────────────────────────────────────────────
// group: 샘플링 묶음(상의/하의/신발), category: 앱 대분류, ko: 상품명에 쓸 한국어, price: [최소, 최대] 원
export const ARTICLE_TYPES = {
  Tshirts: { group: 'top', category: 'top', ko: '티셔츠', price: [15000, 49000], sleeve: 'short' },
  Shirts: { group: 'top', category: 'top', ko: '셔츠', price: [29000, 89000] },
  Tops: { group: 'top', category: 'top', ko: '탑', price: [19000, 59000], sleeve: 'short' },
  Sweatshirts: { group: 'top', category: 'top', ko: '맨투맨', price: [29000, 79000] },
  Sweaters: { group: 'top', category: 'top', ko: '니트', price: [39000, 119000] },
  Jackets: { group: 'top', category: 'outer', ko: '재킷', price: [69000, 229000] },
  Blazers: { group: 'top', category: 'outer', ko: '블레이저', price: [89000, 259000], structured: true },
  'Rain Jacket': { group: 'top', category: 'outer', ko: '레인 재킷', price: [49000, 129000] },
  Jeans: { group: 'bottom', category: 'bottom', ko: '청바지', price: [39000, 119000] },
  Trousers: { group: 'bottom', category: 'bottom', ko: '팬츠', price: [35000, 99000] },
  Shorts: { group: 'bottom', category: 'bottom', ko: '반바지', price: [19000, 49000] },
  'Track Pants': { group: 'bottom', category: 'bottom', ko: '트레이닝 팬츠', price: [29000, 79000], noUsage: true },
  Capris: { group: 'bottom', category: 'bottom', ko: '7부 팬츠', price: [25000, 59000] },
  'Casual Shoes': { group: 'shoes', category: 'shoes', ko: '스니커즈', price: [49000, 139000], noUsage: true },
  'Sports Shoes': { group: 'shoes', category: 'shoes', ko: '운동화', price: [59000, 169000], noUsage: true },
  'Formal Shoes': { group: 'shoes', category: 'shoes', ko: '구두', price: [79000, 199000], noUsage: true },
  Sandals: { group: 'shoes', category: 'shoes', ko: '샌들', price: [29000, 79000] },
  'Sports Sandals': { group: 'shoes', category: 'shoes', ko: '스포츠 샌들', price: [29000, 69000], noUsage: true },
  Flats: { group: 'shoes', category: 'shoes', ko: '플랫 슈즈', price: [29000, 79000] },
  Heels: { group: 'shoes', category: 'shoes', ko: '힐', price: [39000, 109000] },
};

export const GROUP_TARGETS = { top: 200, bottom: 120, shoes: 100 };
export const GENDERS = { Men: 'male', Women: 'female' };

// ── 색상 ────────────────────────────────────────────────────
// baseColour → [한국어, hex]
export const COLOURS = {
  Black: ['블랙', '#2a2b2f'],
  White: ['화이트', '#f6f7f8'],
  'Off White': ['아이보리', '#efe8d8'],
  Cream: ['크림', '#f1e9d6'],
  Grey: ['그레이', '#9ca1a8'],
  'Grey Melange': ['멜란지 그레이', '#b4b6b9'],
  Charcoal: ['차콜', '#4a4e55'],
  Silver: ['실버', '#c0c3c7'],
  Steel: ['스틸 그레이', '#7d858d'],
  'Navy Blue': ['네이비', '#26324b'],
  Blue: ['블루', '#3e6db3'],
  'Turquoise Blue': ['터키 블루', '#3fa7b5'],
  Teal: ['틸', '#2f7f80'],
  Green: ['그린', '#3f7552'],
  'Sea Green': ['씨 그린', '#5fa68a'],
  'Lime Green': ['라임', '#a3c94a'],
  'Fluorescent Green': ['형광 그린', '#9be03c'],
  Olive: ['올리브', '#66703f'],
  Khaki: ['카키', '#6c6b47'],
  Brown: ['브라운', '#76513a'],
  'Coffee Brown': ['커피 브라운', '#5a3d2b'],
  Tan: ['탄', '#b08a5e'],
  Beige: ['베이지', '#d6c4a4'],
  Taupe: ['토프', '#8b7d70'],
  Nude: ['누드', '#d8b8a0'],
  Skin: ['스킨', '#e0bfa6'],
  'Mushroom Brown': ['머쉬룸 브라운', '#a89a8a'],
  Red: ['레드', '#b53a3a'],
  Maroon: ['버건디', '#6e2433'],
  Burgundy: ['버건디', '#6e2433'],
  Rust: ['러스트', '#a5502f'],
  Orange: ['오렌지', '#dd823f'],
  Peach: ['피치', '#f0b89a'],
  Yellow: ['옐로우', '#e6c34f'],
  Mustard: ['머스타드', '#c9a13b'],
  Gold: ['골드', '#c8a24a'],
  Bronze: ['브론즈', '#8c6a3f'],
  Copper: ['코퍼', '#a8653d'],
  Pink: ['핑크', '#e6a7b7'],
  Rose: ['로즈', '#c9737f'],
  Magenta: ['마젠타', '#b0306f'],
  Mauve: ['모브', '#a6808c'],
  Purple: ['퍼플', '#755aa3'],
  Lavender: ['라벤더', '#bcaedb'],
  Metallic: ['메탈릭', '#a7a9ac'],
  Multi: ['멀티', '#8a8f98'],
};

export const USAGE_KO = { Casual: '캐주얼', Formal: '포멀', Sports: '스포츠', 'Smart Casual': '스마트 캐주얼', Party: '파티', Travel: '트래블' };
export const SEASON_KO = { Summer: '여름', Winter: '겨울', Fall: '가을', Spring: '봄' };
const USAGE_TAG = { Casual: '캐주얼', Formal: '오피스', 'Smart Casual': '미니멀', Sports: '스포티', Party: '파티', Travel: '캐주얼' };

// 데이터셋 제품명에서 성별 단어 앞까지가 브랜드
const GENDER_WORDS = /^(men|women|man|woman|men's|women's|woman's|mens|womens|unisex|boys?|girls?|boy's|girl's|kids)$/i;
// 브랜드 뒤에 바로 오는 설명 단어(이 단어부터는 브랜드가 아님)
const DESCRIPTIVE =
  /^(checks?|checked|printed|prints?|striped|stripes?|solid|trousers?|jeans|shirts?|t-shirts?|tshirts?|shorts|jacket|sweater|sweatshirt|shoes?|sandals?|casual|formal|sports?|party|slim|regular|washed|graphic|basic|polo|round|v|hooded|reversible|denim|cotton|leather|black|white|blue|navy|grey|gray|red|green|brown|pink|purple|yellow|orange|beige|olive|khaki|maroon|tan|cream|silver|gold|multi|charcoal|teal|peach|lavender)$/i;
// 성별은 Men/Women인데 실제로는 아동복인 이름
const KIDS_NAME = /\b(kids?|kidswear|girls?|boys?|girl's|boy's|infants?)\b/i; // 'Baby Blue'(색 이름) 때문에 baby는 넣지 않음

/**
 * 브랜드 추출. "United Colors of Benetton Men Blue Shirt" → "United Colors of Benetton".
 * 성별 단어 앞 부분 중에서, 같은 첫 단어로 시작하는 이름들 대부분(60%↑)이 함께 쓰는 만큼만 브랜드로 봄
 * ("Turtle Check Men Shirt" → "Turtle": Check는 상품 설명).
 * prefixCount: 접두어 → 데이터셋 전체에서 그 접두어로 시작하는 이름 수
 */
export function extractBrand(displayName, prefixCount = () => 0) {
  const words = String(displayName ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const g = words.findIndex((w) => GENDER_WORDS.test(w));
  // 성별 단어가 없으면(예: "United Colors of Benetton Green Trouser") 빈도 규칙만으로 최대 4단어까지
  const limit = g > 0 ? Math.min(g, 5) : Math.min(words.length - 1, 4);
  let brand = words[0];
  let prev = prefixCount(words[0]) || 1; // prefixCount는 대소문자 무시
  for (let n = 2; n <= limit; n++) {
    const p = words.slice(0, n).join(' ');
    const c = prefixCount(p);
    // 같은 첫 단어 이름 대부분이 이어 쓰는 단어이거나, 설명 단어가 아니면서 5번 이상 함께 나오면 브랜드에 포함
    // ("Red Tape", "Red Chief"는 각각 브랜드, "Turtle Check"의 Check는 설명)
    if (c >= prev * 0.6 || (c >= 5 && !DESCRIPTIVE.test(words[n - 1]))) {
      brand = p;
      prev = c;
    } else break;
  }
  return brand;
}

/** 이름 접두어(1~5단어) 개수 세기 → extractBrand의 prefixCount */
export function buildPrefixCounter(names) {
  const m = new Map();
  for (const name of names) {
    const words = String(name ?? '').trim().toLowerCase().split(/\s+/).slice(0, 5);
    for (let n = 1; n <= words.length; n++) {
      const p = words.slice(0, n).join(' ');
      m.set(p, (m.get(p) ?? 0) + 1);
    }
  }
  return (p) => m.get(String(p).toLowerCase()) ?? 0;
}

/** "네이비 캐주얼 셔츠"처럼: 색 + (용도) + 종류 */
export function koreanName({ articleType, baseColour, usage }) {
  const type = ARTICLE_TYPES[articleType];
  const color = COLOURS[baseColour]?.[0];
  const use = type?.noUsage ? '' : USAGE_KO[usage] ?? '';
  return [color, use, type?.ko ?? articleType].filter(Boolean).join(' ');
}

/** 종류별 가격 범위 안에서 id로 고정. 1,000원 단위, 끝자리 9,000원 */
export function examplePrice(id, articleType) {
  const [min, max] = ARTICLE_TYPES[articleType]?.price ?? [20000, 80000];
  const steps = Math.floor((max - min) / 10000);
  const step = Math.floor(idUnit(id, 'price') * (steps + 1));
  return min + step * 10000;
}

export const FIT_TYPES = ['slim', 'regular', 'semi-over', 'oversized'];
/** 핏 타입 고정 배정 (레귤러가 가장 흔하도록 비중을 둠) */
export function assignFitType(id) {
  const u = idUnit(id, 'fit');
  return u < 0.2 ? 'slim' : u < 0.6 ? 'regular' : u < 0.82 ? 'semi-over' : 'oversized';
}

// ── 표준 사이즈표 ───────────────────────────────────────────
export const SIZE_LABELS = ['S', 'M', 'L', 'XL'];
const STEPS = [-1, 0, 1, 2]; // M 기준 몇 단계

// 상의 M·레귤러 기준 [어깨너비, 가슴단면, 총장, 소매길이]
const TOP_BASE = {
  male: {
    Tshirts: [46, 53, 70, 21],
    Shirts: [46, 54, 74, 61],
    Tops: [45, 52, 68, 21],
    Sweatshirts: [47, 56, 69, 61],
    Sweaters: [46, 54, 68, 62],
    Jackets: [47, 57, 70, 63],
    Blazers: [46, 54, 73, 62],
    'Rain Jacket': [48, 59, 74, 63],
  },
  female: {
    Tshirts: [38, 47, 62, 17],
    Shirts: [38, 48, 66, 57],
    Tops: [37, 46, 60, 16],
    Sweatshirts: [40, 51, 62, 57],
    Sweaters: [39, 49, 62, 58],
    Jackets: [39, 50, 62, 59],
    Blazers: [39, 48, 64, 58],
    'Rain Jacket': [40, 53, 68, 59],
  },
};
// 핏 타입별 M 보정 [어깨, 가슴단면, 총장, 소매] — 오버핏은 어깨가 떨어져 소매가 짧아짐
const TOP_FIT = {
  slim: [-1.5, -2.5, -1, 0],
  regular: [0, 0, 0, 0],
  'semi-over': [3, 3, 1, -1],
  oversized: [6, 6, 2, -2],
};
// 한 사이즈당 변화 [어깨, 가슴단면, 총장, 소매(긴팔)]
const TOP_GRADE = { male: [1.5, 2.5, 2, 1], female: [1, 2, 1.5, 1] };

// 하의 M·레귤러 기준 [허리단면, 엉덩이단면, 허벅지단면, 밑단단면, 총장, 밑위]
const BOTTOM_BASE = {
  male: {
    Jeans: [41, 52, 31, 18.5, 102, 27],
    Trousers: [41, 52, 31, 19, 101, 27],
    Shorts: [41, 53, 32, 29, 48, 28],
    'Track Pants': [39, 54, 32, 15, 100, 30],
    Capris: [41, 52, 31, 22, 78, 27],
  },
  female: {
    Jeans: [35, 47, 28, 16, 97, 25],
    Trousers: [35, 48, 29, 20, 96, 27],
    Shorts: [36, 49, 30, 30, 35, 26],
    'Track Pants': [34, 50, 29, 13, 95, 27],
    Capris: [35, 48, 28, 17, 80, 25],
  },
};
// 핏 타입별 보정 [허리, 엉덩이, 허벅지, 밑단, 총장, 밑위]
const BOTTOM_FIT = {
  slim: [0, -1.5, -2, -2.5, 0, -0.5],
  regular: [0, 0, 0, 0, 0, 0],
  'semi-over': [0, 1.5, 2.5, 2.5, 0.5, 0.5],
  oversized: [0, 3, 4, 5, 1, 1],
};
const BOTTOM_GRADE = { male: [2.5, 2.5, 1.5, 0.7, 1, 0.7], female: [2, 2, 1.2, 0.6, 1, 0.6] };

const r1 = (v) => Math.round(v * 10) / 10;
const unknownStock = () => ({ status: 'unknown', quantity: null });

/** 상의 표준 실측 S~XL (fitPredict의 필수 4항목: 어깨너비·가슴단면·총장·소매길이) */
export function topSizes(articleType, gender, fitType) {
  const base = TOP_BASE[gender]?.[articleType] ?? TOP_BASE[gender]?.Tshirts ?? TOP_BASE.male.Tshirts;
  const fit = TOP_FIT[fitType] ?? TOP_FIT.regular;
  const grade = [...(TOP_GRADE[gender] ?? TOP_GRADE.male)];
  if (ARTICLE_TYPES[articleType]?.sleeve === 'short') grade[3] = 0.5;
  return SIZE_LABELS.map((label, i) => {
    const v = base.map((b, k) => r1(b + fit[k] + grade[k] * STEPS[i]));
    return { label, measurements: { shoulderWidth: v[0], chestHalf: v[1], totalLength: v[2], sleeveLength: v[3] }, stock: unknownStock() };
  });
}

/** 하의 표준 실측 S~XL */
export function bottomSizes(articleType, gender, fitType) {
  const base = BOTTOM_BASE[gender]?.[articleType] ?? BOTTOM_BASE[gender]?.Trousers ?? BOTTOM_BASE.male.Trousers;
  const fit = BOTTOM_FIT[fitType] ?? BOTTOM_FIT.regular;
  const grade = [...(BOTTOM_GRADE[gender] ?? BOTTOM_GRADE.male)];
  if (articleType === 'Shorts') grade[4] = 0.5;
  return SIZE_LABELS.map((label, i) => {
    const v = base.map((b, k) => r1(b + fit[k] + grade[k] * STEPS[i]));
    return {
      label,
      measurements: { waistHalf: v[0], hipHalf: v[1], thighHalf: v[2], hemHalf: v[3], totalLength: v[4], rise: v[5] },
      stock: unknownStock(),
    };
  });
}

export const SHOE_WIDTH = { normal: '보통', wide: '넓음' };
/** 신발: 발 길이(mm) 사이즈와 발볼. 남성 250~290, 여성 230~260 (5mm 단위) */
export function shoeSizes(id, gender) {
  const [from, to] = gender === 'female' ? [230, 260] : [250, 290];
  const width = idUnit(id, 'width') < 0.7 ? 'normal' : 'wide';
  const sizes = [];
  for (let mm = from; mm <= to; mm += 5) sizes.push({ label: String(mm), measurements: { lengthMm: mm, width }, stock: unknownStock() });
  return { sizes, width };
}

function styleTags(articleType, usage, fitType) {
  const tags = new Set();
  if (USAGE_TAG[usage]) tags.add(USAGE_TAG[usage]);
  if (fitType === 'oversized' || fitType === 'semi-over') tags.add('스트릿');
  if (['Sports Shoes', 'Track Pants', 'Sports Sandals'].includes(articleType)) tags.add('스포티');
  if (['Blazers', 'Formal Shoes'].includes(articleType)) tags.add('오피스');
  if (!tags.size) tags.add('캐주얼');
  return [...tags];
}

/**
 * 데이터셋 한 줄 → 상품.
 * row: { id, gender, masterCategory, subCategory, articleType, baseColour, season, year, usage, productDisplayName }
 */
export function datasetRowToProduct(row, { prefixCount } = {}) {
  const id = String(row.id);
  const type = ARTICLE_TYPES[row.articleType];
  if (!type) throw new Error(`가져오지 않는 종류: ${row.articleType}`);
  const gender = GENDERS[row.gender];
  if (!gender) throw new Error(`가져오지 않는 성별: ${row.gender}`);
  const [color, colorHex] = COLOURS[row.baseColour] ?? [row.baseColour ?? '', ''];
  const category = type.category;
  const fitType = category === 'shoes' ? undefined : assignFitType(id);

  let sizes;
  let shoeWidth;
  if (category === 'shoes') ({ sizes, width: shoeWidth } = shoeSizes(id, gender));
  else if (category === 'bottom') sizes = bottomSizes(row.articleType, gender, fitType);
  else sizes = topSizes(row.articleType, gender, fitType);

  const product = {
    id: `dataset-${id}`,
    source: 'dataset',
    datasetId: Number(row.id),
    originalName: row.productDisplayName,
    display: {
      name: koreanName(row),
      brand: extractBrand(row.productDisplayName, prefixCount),
      price: examplePrice(id, row.articleType),
    },
    priceLabel: PRICE_LABEL,
    image: `/catalog/${id}.jpg`,
    category,
    subCategory: type.ko,
    articleType: row.articleType,
    gender,
    color,
    ...(colorHex ? { colorHex } : {}),
    baseColour: row.baseColour ?? null,
    season: row.season ?? null,
    usage: row.usage ?? null,
    ...(row.year != null && Number.isFinite(Number(row.year)) ? { year: Number(row.year) } : {}),
    ...(fitType ? { fitType } : {}),
    ...(category === 'top' || category === 'outer' ? { shoulderStructure: type.structured ? 'structured' : 'soft' } : {}),
    ...(shoeWidth ? { shoeWidth } : {}),
    styleTags: styleTags(row.articleType, row.usage, fitType),
    sizes,
    measureLabel: MEASURE_LABEL,
    sizeChart: { status: 'none', source: 'standard', verified: false },
    ...(category === 'top' || category === 'outer' ? { fitReady: true } : {}),
  };
  return product;
}

/** 가져올 줄인지: 남성·여성, 위 목록에 있는 종류, 이름·색 있음. 전통 의상(usage Ethnic)·이름에 Kids/Girls 등이 있는 아동복은 제외 */
export function isWantedRow(row) {
  return Boolean(
    GENDERS[row?.gender] &&
      ARTICLE_TYPES[row?.articleType] &&
      row?.productDisplayName &&
      row?.baseColour &&
      row?.usage !== 'Ethnic' &&
      !KIDS_NAME.test(row.productDisplayName),
  );
}

/**
 * 고정 시드 층화 샘플링. 묶음(상의/하의/신발)마다 (종류×성별) 칸을 만들고
 * 각 칸을 시드로 섞은 뒤 칸을 돌아가며 하나씩 뽑아 종류·성별이 고르게 섞이게 함.
 */
export function stratifiedSample(rows, { targets = GROUP_TARGETS, seed = 20261123, accept = () => true } = {}) {
  const out = [];
  for (const [group, target] of Object.entries(targets)) {
    const cells = new Map();
    for (const r of rows) {
      if (ARTICLE_TYPES[r.articleType]?.group !== group) continue;
      const key = `${r.articleType}|${r.gender}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(r);
    }
    const keys = [...cells.keys()].sort();
    const queues = keys.map((k) => {
      const list = [...cells.get(k)].sort((a, b) => Number(a.id) - Number(b.id));
      const rand = seededRandom(hash32(`${seed}|${k}`));
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    });
    const picked = [];
    while (picked.length < target && queues.some((q) => q.length)) {
      for (const q of queues) {
        if (picked.length >= target) break;
        // accept를 통과하지 못한 줄(예: 고해상도 이미지 없음)은 건너뛰고 같은 칸(종류×성별)의 다음 후보를 씀.
        // 다른 칸의 순서는 그대로라 나머지 상품은 바뀌지 않음
        while (q.length && !accept(q[0])) q.shift();
        if (q.length) picked.push(q.shift());
      }
    }
    out.push(...picked);
  }
  return out;
}
