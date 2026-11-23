import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseSizeTable, pickSizeTable, parseNumber, isFitReadyTop } from './sizeTable.js';
import { normalizeImport, classify, cleanProductName, productNoOf, shopOf } from './normalize.js';
import { guessColor, guessFitType, guessShoulderStructure } from './estimate.js';
import { extractFromHtml } from './htmlExtract.js';
import { draftToProduct, upsertProduct, validateDraft, productIdOf, autoSaveCheck } from './toProduct.js';
import { bookmarkletHref, pageCollector } from './bookmarklet.js';
import { hasFitMeasurements, productName, productLink } from '../catalog.js';
import { hasTopMeasurements, predictFit, estimateSleeveWidth, garmentForDrawing } from '../fitPredict.js';
import { parseModelJson, modelTableToSizes, readImageWithFallback } from '../../../api/_lib/sizeChartVision.js';
import importHandler from '../../../api/products/import.js';
import readChartHandler from '../../../api/products/read-chart.js';

const TOP_TABLE = [
  ['cm', '총장', '어깨너비', '가슴단면', '소매길이', '소매통'],
  ['S', '68', '48', '53.5', '21', '20'],
  ['M', '70', '50', '56', '22', '21'],
  ['L', '72cm', '52', '58.5', '23', '-'],
];

function fakeRes() {
  const res = { statusCode: 0, body: null };
  res.status = (c) => ((res.statusCode = c), res);
  res.json = (o) => ((res.body = o), res);
  return res;
}

describe('실측표 글자 읽기', () => {
  test('행=사이즈 표를 필드로 나눔, 빈 칸은 null', () => {
    const r = parseSizeTable(TOP_TABLE, 'top');
    assert.deepEqual(r.fields, ['totalLength', 'shoulderWidth', 'chestHalf', 'sleeveLength', 'sleeveWidth']);
    assert.equal(r.sizes.length, 3);
    assert.deepEqual(r.sizes[0], { label: 'S', measurements: { shoulderWidth: 48, chestHalf: 53.5, totalLength: 68, sleeveLength: 21, sleeveWidth: 20 } });
    assert.equal(r.sizes[2].measurements.totalLength, 72);
    assert.equal(r.sizes[2].measurements.sleeveWidth, null);
  });

  test('열=사이즈 표(전치)와 둘레→단면 환산', () => {
    const t = [
      ['사이즈', 'M', 'L'],
      ['가슴둘레', '108', '114'],
      ['총기장', '70', '72'],
      ['어깨', '50', '52'],
      ['소매 기장', '60', '61'],
      ['소매단면', '20', '21'],
    ];
    const r = parseSizeTable(t, 'top');
    assert.deepEqual(r.sizes.map((s) => s.label), ['M', 'L']);
    assert.equal(r.sizes[0].measurements.chestHalf, 54);
    assert.equal(r.sizes[1].measurements.chestHalf, 57);
    assert.equal(r.sizes[0].measurements.sleeveLength, 60);
    assert.equal(r.sizes[0].measurements.sleeveWidth, 20);
    assert.equal(r.sizes[0].measurements.totalLength, 70);
    assert.ok(isFitReadyTop(r.sizes[0].measurements));
  });

  test('하의 표', () => {
    const t = [
      ['사이즈', '허리단면', '엉덩이단면', '허벅지단면', '밑위', '밑단단면', '총장'],
      ['30', '40', '52', '33', '30', '23', '102'],
    ];
    const r = parseSizeTable(t, 'bottom');
    assert.deepEqual(r.sizes[0].measurements, { waistHalf: 40, hipHalf: 52, thighHalf: 33, rise: 30, hemHalf: 23, totalLength: 102 });
  });

  test('실측과 무관한 표는 고르지 않음', () => {
    const notSize = [['배송', '교환'], ['무료', '7일']];
    assert.equal(pickSizeTable([notSize], 'top'), null);
    assert.equal(pickSizeTable([notSize, TOP_TABLE], 'top').sizes.length, 3);
  });

  test('숫자 읽기', () => {
    assert.equal(parseNumber('약 68.5cm'), 68.5);
    assert.equal(parseNumber('-'), null);
    assert.equal(parseNumber(''), null);
  });

  test('핏 예측은 어깨·가슴단면·총장·소매길이 네 항목이면 됨 (소매통은 없어도 됨)', () => {
    const four = { shoulderWidth: 48, chestHalf: 53, totalLength: 68, sleeveLength: 21, sleeveWidth: null };
    assert.equal(isFitReadyTop(four), true);
    assert.equal(hasTopMeasurements(four), true);
    assert.equal(hasTopMeasurements({ ...four, sleeveWidth: 20 }), true);
    assert.equal(isFitReadyTop({ ...four, sleeveLength: null }), false);
    assert.equal(hasTopMeasurements({ ...four, chestHalf: undefined }), false);
  });

  test('행에 사이즈 이름 칸이 없고 첫 열 표가 따로 있으면 그 표의 이름을 씀', () => {
    const labels = [['cm'], ['M'], ['L'], ['XL'], ['XXL']];
    const values = [
      ['총장', '어깨너비', '가슴단면', '소매길이'],
      ['68', '50', '55', '60'],
      ['70', '52', '57', '61'],
      ['72', '54', '59', '62'],
      ['74', '56', '61', '63'],
    ];
    const r = pickSizeTable([labels, values], 'top');
    assert.deepEqual(r.sizes.map((s) => s.label), ['M', 'L', 'XL', 'XXL']);
    assert.deepEqual(r.sizes[0].measurements, { shoulderWidth: 50, chestHalf: 55, totalLength: 68, sleeveLength: 60, sleeveWidth: null });
    assert.deepEqual(r.raw[1], ['M', '68', '50', '55', '60']);
  });

  test('머리글에 모서리 칸이 있는데 행이 한 칸 짧으면 사이즈 옵션 글자로 이름을 채움', () => {
    const t = [
      ['사이즈', '총장', '어깨너비', '가슴단면', '소매길이'],
      ['68', '50', '55', '60'],
      ['70', '52', '57', '61'],
    ];
    const r = pickSizeTable([t], 'top', { sizeHints: ['M', 'L'] });
    assert.deepEqual(r.sizes.map((s) => s.label), ['M', 'L']);
    assert.equal(r.sizes[1].measurements.totalLength, 70);
    // 이름을 못 찾으면 사이즈1… 로 두고 표시
    const g = parseSizeTable(t, 'top');
    assert.deepEqual(g.sizes.map((s) => s.label), ['사이즈1', '사이즈2']);
    assert.equal(g.labelsFrom, 'none');
  });

  test('머리글에 모서리 칸만 빠지고 행에는 사이즈 이름이 있으면 칸을 맞춤', () => {
    const r = parseSizeTable(
      [
        ['총장', '어깨너비', '가슴단면', '소매길이'],
        ['M', '68', '50', '55', '60'],
        ['L', '70', '52', '57', '61'],
      ],
      'top',
    );
    assert.deepEqual(r.sizes.map((s) => s.label), ['M', 'L']);
    assert.equal(r.sizes[0].measurements.totalLength, 68);
    assert.equal(r.sizes[0].measurements.sleeveLength, 60);
  });
});

describe('페이지 정보 정리', () => {
  const raw = {
    url: 'https://www.musinsa.com/products/1234567',
    title: '베이직 오버핏 반팔 티셔츠 BLACK - 사이즈 & 후기 | 무신사',
    meta: { 'og:title': '베이직 오버핏 반팔 티셔츠 BLACK - 사이즈 & 후기 | 무신사', 'product:price:amount': '29000' },
    jsonLd: [{ '@context': 'https://schema.org', '@type': 'Product', name: '베이직 오버핏 반팔 티셔츠 BLACK', brand: { '@type': 'Brand', name: '샘플브랜드' }, offers: { '@type': 'Offer', price: '29000' } }],
    appData: [],
    breadcrumbs: ['홈', '상의', '반소매 티셔츠'],
    tables: [TOP_TABLE],
    images: [{ src: 'https://image.example.com/detail/size_chart.jpg', alt: '사이즈', width: 800, height: 600 }],
  };

  test('JSON-LD·카테고리 경로·글자 실측표', () => {
    const d = normalizeImport(raw);
    assert.equal(d.name, '베이직 오버핏 반팔 티셔츠 BLACK');
    assert.equal(d.brand, '샘플브랜드');
    assert.equal(d.price, 29000);
    assert.equal(d.color, '블랙');
    assert.match(d.colorHex, /^#[0-9a-f]{6}$/);
    assert.equal(d.category, 'top');
    assert.equal(d.subCategory, '반소매 티셔츠');
    assert.equal(d.fitType, 'oversized');
    assert.equal(d.shoulderStructure, 'soft');
    assert.equal(d.shop, '무신사');
    assert.equal(d.productNo, '1234567');
    assert.equal(d.sizeChart.status, 'text');
    assert.equal(d.sizes.length, 3);
  });

  test('글자 표가 없고 실측표 이미지가 있으면 이미지라 AI 필요', () => {
    const d = normalizeImport({ ...raw, tables: [] });
    assert.equal(d.sizeChart.status, 'image');
    assert.deepEqual(d.sizeChart.imageUrls, ['https://image.example.com/detail/size_chart.jpg']);
  });

  test('둘 다 없으면 없음', () => {
    const d = normalizeImport({ ...raw, tables: [], images: [] });
    assert.equal(d.sizeChart.status, 'none');
  });

  test('앱 내부 데이터(__NEXT_DATA__ 모양)에서도 찾음', () => {
    const d = normalizeImport({
      url: 'https://shop.example.com/goods/998877',
      meta: {},
      jsonLd: [],
      appData: [{ props: { pageProps: { goods: { goodsNm: '와이드 데님 팬츠 (중청)', brandName: 'DENIMCO', goodsPrice: { salePrice: 59000 }, category: { categoryDepth1Name: '바지', categoryDepth2Name: '데님 팬츠' } } } } }],
      tables: [],
      images: [],
    });
    assert.equal(d.name, '와이드 데님 팬츠 (중청)');
    assert.equal(d.brand, 'DENIMCO');
    assert.equal(d.price, 59000);
    assert.equal(d.category, 'bottom');
    assert.equal(d.subCategory, '데님 팬츠');
    assert.equal(d.fitType, undefined);
  });

  test('카테고리 분류', () => {
    assert.deepEqual(classify(['상의', '맨투맨/스웨트'], ''), { category: 'top', subCategory: '맨투맨/스웨트셔츠' });
    assert.deepEqual(classify(['상의', '긴소매 티셔츠'], ''), { category: 'top', subCategory: '긴소매 티셔츠' });
    assert.deepEqual(classify(['바지', '코튼 팬츠'], ''), { category: 'bottom', subCategory: '코튼 팬츠/슬랙스' });
    assert.deepEqual(classify(['바지', '슈트 팬츠/슬랙스'], ''), { category: 'bottom', subCategory: '코튼 팬츠/슬랙스' });
    assert.deepEqual(classify(['신발', '스니커즈'], ''), { category: 'shoes', subCategory: '스니커즈' });
    assert.deepEqual(classify([], '옥스포드 셔츠'), { category: 'top', subCategory: '셔츠/블라우스' });
    assert.equal(classify([], '알 수 없는 물건').category, null);
  });

  test('상품명·링크 도우미', () => {
    assert.equal(cleanProductName('무지 티셔츠 - 사이즈 & 후기 | 무신사'), '무지 티셔츠');
    assert.equal(productNoOf('https://www.musinsa.com/products/3456789?x=1'), '3456789');
    assert.equal(shopOf('https://www.musinsa.com/products/1'), '무신사');
  });

  test('추정 규칙', () => {
    assert.equal(guessColor(['[2PACK] 네이비 / 화이트 티셔츠']), '네이비');
    assert.equal(guessColor(['아무 색도 없음']), '');
    assert.equal(guessFitType('세미오버 맨투맨'), 'semi-over');
    assert.equal(guessFitType('슬림핏 긴팔'), 'slim');
    assert.equal(guessFitType('기본 티셔츠'), 'regular');
    assert.equal(guessShoulderStructure('숄더 패드 티셔츠'), 'structured');
    assert.equal(guessShoulderStructure('무지 티셔츠'), 'soft');
  });
});

describe('링크 1개 HTML 읽기', () => {
  test('meta·JSON-LD·표·이미지를 raw로', () => {
    const html = `<html><head><title>코튼 치노 팬츠 | 샵</title>
      <meta property="og:title" content="코튼 치노 팬츠 &amp; 벨트">
      <script type="application/ld+json">{"@type":"Product","name":"코튼 치노 팬츠","offers":{"price":"45000"}}</script>
      </head><body><table><tr><th>사이즈</th><th>허리단면</th><th>총장</th></tr><tr><td>30</td><td>40</td><td>102</td></tr></table>
      <img src="//cdn.example.com/a.jpg" alt="실측 사이즈"><img data-src="/b.png"></body></html>`;
    const raw = extractFromHtml(html, 'https://shop.example.com/goods/555');
    assert.equal(raw.meta['og:title'], '코튼 치노 팬츠 & 벨트');
    assert.equal(raw.jsonLd[0].name, '코튼 치노 팬츠');
    assert.deepEqual(raw.tables[0][1], ['30', '40', '102']);
    assert.equal(raw.images[0].src, 'https://cdn.example.com/a.jpg');
    assert.equal(raw.images[1].src, 'https://shop.example.com/b.png');
    const d = normalizeImport(raw);
    assert.equal(d.category, 'bottom');
    assert.equal(d.sizeChart.status, 'text');
    assert.equal(d.sizes[0].measurements.waistHalf, 40);
  });
});

describe('products.json 반영', () => {
  const now = new Date('2026-11-23T00:00:00Z');
  const base = normalizeImport({
    url: 'https://www.musinsa.com/products/1234567',
    jsonLd: [{ '@type': 'Product', name: '무지 반팔 티셔츠 화이트', brand: 'B', offers: { price: 19000 } }],
    breadcrumbs: ['상의', '반소매 티셔츠'],
    tables: [TOP_TABLE],
    images: [],
  });

  test('상의: source collected, 실측 있으면 fitReady', () => {
    const p = draftToProduct(base, { now });
    assert.equal(p.source, 'collected');
    assert.equal(p.id, 'collected-musinsa-1234567');
    assert.equal(p.link, 'https://www.musinsa.com/products/1234567');
    assert.equal(p.display.price, 19000);
    assert.equal(p.colorHex, '#f6f7f8');
    assert.equal(p.shoulderStructure, 'soft');
    assert.equal(p.fitType, 'regular');
    assert.equal(p.sizeChart.status, 'text');
    assert.equal(p.fitReady, true);
    assert.equal(p.sizes[2].measurements.sleeveWidth, null);
    assert.ok(hasFitMeasurements(p));
    assert.equal(productName(p), '무지 반팔 티셔츠 화이트');
    assert.equal(productLink(p), p.link);
  });

  test('실측 없는 상의는 핏 예측 제외(실측 정보 없음)', () => {
    const p = draftToProduct({ ...base, sizes: [{ label: 'M', measurements: {} }], sizeChart: { status: 'none' } }, { now });
    assert.equal(p.fitReady, false);
    assert.equal(hasFitMeasurements(p), false);
    assert.equal(p.sizes[0].measurements, undefined);
  });

  test('신발: 실측·어깨 구조 없이 코디용', () => {
    const p = draftToProduct({ ...base, category: 'shoes', subCategory: '스니커즈', sizes: [{ label: '260' }, { label: '270' }] }, { now });
    assert.equal(p.shoulderStructure, undefined);
    assert.equal(p.fitType, undefined);
    assert.deepEqual(p.sizes.map((s) => s.label), ['260', '270']);
    assert.equal(p.fitReady, false);
  });

  test('같은 상품은 교체, 새 상품은 추가', () => {
    const p = draftToProduct(base, { now });
    const c1 = upsertProduct({ products: [{ id: 'x' }] }, p, { now });
    assert.equal(c1.products.length, 2);
    assert.equal(c1.replaced, false);
    const c2 = upsertProduct(c1, { ...p, color: '블랙' }, { now });
    assert.equal(c2.products.length, 2);
    assert.equal(c2.replaced, true);
    assert.equal(c2.products[1].color, '블랙');
  });

  test('검증', () => {
    assert.deepEqual(validateDraft(base), []);
    assert.ok(validateDraft({ ...base, name: '' }).length);
    assert.ok(validateDraft({ ...base, url: 'ftp://x' }).length);
    assert.ok(validateDraft({ ...base, sizes: [{ label: 'M' }, { label: 'M' }] }).length);
    assert.equal(productIdOf({ url: 'https://www.musinsa.com/products/42424242' }), 'collected-musinsa-42424242');
  });
});

describe('색상·자동 저장', () => {
  const page = (extra) => ({
    url: 'https://www.musinsa.com/products/555',
    jsonLd: [{ '@type': 'Product', name: '베이직 긴소매 티셔츠', brand: { name: 'B' }, offers: { price: '29000' } }],
    breadcrumbs: ['상의', '긴소매 티셔츠'],
    tables: [
      [
        ['cm', '총장', '어깨너비', '가슴단면', '소매길이'],
        ['M', '68', '50', '55', '60'],
        ['L', '70', '52', '57', '61'],
      ],
    ],
    ...extra,
  });

  test('선택된 색상 옵션 → 없으면 색상 목록 첫 번째, colorHex 추정', () => {
    let d = normalizeImport(page({ colorHints: { selected: ['NAVY'], listed: ['BLACK', 'NAVY'] } }));
    assert.equal(d.color, '네이비');
    assert.equal(d.colorHex, '#26324b');
    d = normalizeImport(page({ colorHints: { listed: ['멜란지 그레이', '블랙'] } }));
    assert.equal(d.color, '멜란지');
    assert.ok(d.colorHex);
    d = normalizeImport(page({ colorHints: { labeled: ['차콜'] } }));
    assert.equal(d.color, '차콜');
    // 표준 이름으로 못 바꾸면 옵션 글자 그대로, 색 코드는 비움
    d = normalizeImport(page({ colorHints: { selected: ['DUSK'] } }));
    assert.equal(d.color, 'DUSK');
    assert.equal(d.colorHex, '');
  });

  test('상의: 상품명·가격·사이즈 이름·실측 4개가 다 있으면 자동 저장', () => {
    const d = normalizeImport(page({}));
    assert.deepEqual(autoSaveCheck(d), { ok: true, missing: [] });
    const noPrice = autoSaveCheck({ ...d, price: null });
    assert.equal(noPrice.ok, false);
    assert.deepEqual(noPrice.missing, ['가격']);
    const missingSleeve = autoSaveCheck({ ...d, sizes: [d.sizes[0], { label: 'L', measurements: { ...d.sizes[1].measurements, sleeveLength: null } }] });
    assert.equal(missingSleeve.ok, false);
    assert.deepEqual(autoSaveCheck({ ...d, sizeChart: { ...d.sizeChart, labelsGuessed: true } }).missing, ['사이즈 이름']);
  });

  test('하의·신발: 상품명·브랜드·가격·색상만 있으면 자동 저장(실측 무관)', () => {
    const base = { url: 'https://www.musinsa.com/products/9', name: '와이드 데님', brand: 'B', price: 49000, color: '블루', category: 'bottom', sizes: [] };
    assert.equal(autoSaveCheck(base).ok, true);
    assert.equal(autoSaveCheck({ ...base, category: 'shoes' }).ok, true);
    assert.deepEqual(autoSaveCheck({ ...base, color: '' }).missing, ['색상']);
    assert.deepEqual(autoSaveCheck({ ...base, brand: '' }).missing, ['브랜드']);
  });
});

describe('소매통 없는 실측', () => {
  const BODY = { shoulderWidth: 46, chestCirc: 96, torsoLength: 46, armLength: 58, armCirc: 30 };
  const G = { shoulderWidth: 48, chestHalf: 55, totalLength: 70, sleeveLength: 61 };

  test('소매통 판정은 정보 없음, 나머지는 정상 판정', () => {
    const r = predictFit(BODY, G);
    const sw = r.parts.find((p) => p.part === 'sleeveWidth');
    assert.equal(sw.status, 'unknown');
    assert.equal(sw.statusLabel, '정보 없음');
    assert.equal(sw.severity, 0);
    assert.ok(r.parts.filter((p) => p.part !== 'sleeveWidth').every((p) => ['tight', 'fit', 'loose'].includes(p.status)));
    assert.doesNotMatch(r.summary, /소매통/);
  });

  test('3D 옷은 가슴단면·핏 타입으로 소매통을 추정', () => {
    assert.equal(estimateSleeveWidth(55, 'regular'), 19.8);
    assert.ok(estimateSleeveWidth(55, 'oversized') > estimateSleeveWidth(55, 'slim'));
    const g = garmentForDrawing(G, 'oversized');
    assert.equal(g.sleeveWidth, 22);
    assert.equal(g.sleeveWidthEstimated, true);
    assert.equal(garmentForDrawing({ ...G, sleeveWidth: 21 }).sleeveWidth, 21);
    assert.equal(garmentForDrawing({ ...G, chestHalf: null }), undefined);
  });
});

describe('북마클릿', () => {
  test('javascript: 주소이고 그대로 실행 가능한 코드', () => {
    const href = bookmarkletHref('http://localhost:5173');
    assert.match(href, /^javascript:/);
    const code = decodeURIComponent(href.slice('javascript:'.length));
    assert.ok(code.includes('"http://localhost:5173"'));
    assert.doesNotThrow(() => new Function(code));
    // 페이지에서 다른 요청을 만들지 않음(fetch/XMLHttpRequest/sendBeacon 없음)
    assert.doesNotMatch(pageCollector.toString(), /fetch\(|XMLHttpRequest|sendBeacon|location\s*=|location\.href\s*=/);
  });
});

describe('실측표 AI 읽기', () => {
  test('모델 답에서 JSON 꺼내기', () => {
    assert.deepEqual(parseModelJson('설명\n```json\n{"columns":[],"rows":[]}\n```'), { columns: [], rows: [] });
    assert.throws(() => parseModelJson('없음'));
  });

  test('둘레는 단면, 못 읽은 값은 null', () => {
    const { sizes } = modelTableToSizes({
      columns: ['총장', '어깨너비', '가슴둘레', '소매길이', '소매통'],
      rows: [{ label: 'M', values: [70, 50, 112, 22, null] }],
    });
    assert.deepEqual(sizes, [{ label: 'M', measurements: { shoulderWidth: 50, chestHalf: 56, totalLength: 70, sleeveLength: 22, sleeveWidth: null } }]);
  });

  const env = { OPENROUTER_API_KEY: 'k1', GEMINI_API_KEY: 'k2' };
  const ok = { columns: [], rows: [] };
  const provider = (name, outcomes) => {
    const calls = [];
    return {
      name,
      calls,
      enabled: (e) => Boolean(e[name === 'openrouter' ? 'OPENROUTER_API_KEY' : 'GEMINI_API_KEY']),
      call: async () => {
        const o = outcomes[calls.length] ?? outcomes.at(-1);
        calls.push(o);
        if (typeof o === 'number') throw Object.assign(new Error(`${name} ${o}`), { status: o });
        return { text: JSON.stringify(o), model: `${name}-model` };
      },
    };
  };

  test('OpenRouter 한도(429)면 Gemini로', async () => {
    const or = provider('openrouter', [429]);
    const gm = provider('gemini', [ok]);
    const r = await readImageWithFallback({}, { env, providers: [or, gm] });
    assert.equal(r.provider, 'gemini');
    assert.equal(or.calls.length, 1);
  });

  test('재시도는 최대 1번', async () => {
    const or = provider('openrouter', [500]);
    const gm = provider('gemini', [500, 500, ok]);
    await assert.rejects(readImageWithFallback({}, { env, providers: [or, gm] }));
    assert.equal(or.calls.length + gm.calls.length, 3);
  });

  test('둘 다 한도면 rateLimited로 실패, 키 값은 메시지에 없음', async () => {
    const or = provider('openrouter', [429]);
    const gm = provider('gemini', [429]);
    const err = await readImageWithFallback({}, { env, providers: [or, gm] }).catch((e) => e);
    assert.equal(err.rateLimited, true);
    assert.equal(gm.calls.length, 1);
    assert.doesNotMatch(err.message, /k1|k2/);
  });

  test('API: 하의·신발은 AI 읽기 거부, 30개 초과 거부', async () => {
    const r1 = fakeRes();
    await readChartHandler({ method: 'POST', body: { category: 'bottom', imageUrl: 'https://x.example/a.png' } }, r1);
    assert.equal(r1.statusCode, 400);
    const r2 = fakeRes();
    await readChartHandler({ method: 'POST', body: { items: Array.from({ length: 31 }, () => ({ category: 'top' })) } }, r2);
    assert.equal(r2.statusCode, 400);
  });

  test('API: 북마클릿 원자료 → 초안', async () => {
    const res = fakeRes();
    await importHandler({ method: 'POST', body: { raw: { url: 'https://www.musinsa.com/products/1', breadcrumbs: ['신발', '스니커즈'], jsonLd: [{ '@type': 'Product', name: '캔버스 스니커즈' }] } } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.draft.category, 'shoes');
    assert.equal(res.body.draft.sizeChart.status, 'none');
  });
});

describe('배포판(Vercel) 안전 장치', () => {
  const fakeRes = () => {
    const r = { code: 0, body: null };
    r.status = (c) => ((r.code = c), r);
    r.json = (b) => ((r.body = b), r);
    return r;
  };
  const withEnv = async (patch, fn) => {
    const keep = Object.fromEntries(Object.keys(patch).map((k) => [k, process.env[k]]));
    for (const [k, v] of Object.entries(patch)) if (v == null) delete process.env[k]; else process.env[k] = v;
    try { await fn(); } finally { for (const [k, v] of Object.entries(keep)) if (v == null) delete process.env[k]; else process.env[k] = v; }
  };

  test('배포판에서는 링크로 외부 페이지를 가져오지 않음(북마클릿 원자료는 그대로)', async () => {
    await withEnv({ VERCEL: '1' }, async () => {
      const r = fakeRes();
      await importHandler({ method: 'POST', body: { url: 'https://www.musinsa.com/products/1' } }, r);
      assert.equal(r.code, 403);
      assert.equal(r.body.hostedOff, true);
      const ok = fakeRes();
      await importHandler({ method: 'POST', body: { raw: { url: 'https://www.musinsa.com/products/1', jsonLd: [{ '@type': 'Product', name: '티셔츠' }] } } }, ok);
      assert.equal(ok.code, 200);
    });
  });

  test('AI 키가 없으면 에러 대신 직접 입력 안내, 배포판은 외부 이미지 주소 거부', async () => {
    await withEnv({ OPENROUTER_API_KEY: null, GEMINI_API_KEY: null, VERCEL: null }, async () => {
      const r = fakeRes();
      await readChartHandler({ method: 'POST', body: { category: 'top', imageBase64: 'aGVsbG8=', mime: 'image/png' } }, r);
      assert.equal(r.code, 503);
      assert.equal(r.body.noAiKey, true);
      assert.match(r.body.error, /직접 입력/);
    });
    await withEnv({ OPENROUTER_API_KEY: 'test-key', VERCEL: '1' }, async () => {
      const r = fakeRes();
      await readChartHandler({ method: 'POST', body: { category: 'top', imageUrl: 'https://x.example/a.png' } }, r);
      assert.equal(r.code, 403);
      assert.equal(r.body.hostedOff, true);
    });
  });

  test('배포판은 상품 저장을 막고 안내', async () => {
    const { default: saveHandler } = await import('../../../api/products/save.js');
    await withEnv({ VERCEL: '1' }, async () => {
      const r = fakeRes();
      await saveHandler({ method: 'POST', body: { draft: {} } }, r);
      assert.equal(r.code, 403);
      assert.match(r.body.error, /로컬/);
    });
  });
});
