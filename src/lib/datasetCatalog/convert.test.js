import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  extractBrand,
  buildPrefixCounter,
  koreanName,
  examplePrice,
  assignFitType,
  topSizes,
  bottomSizes,
  shoeSizes,
  datasetRowToProduct,
  isWantedRow,
  stratifiedSample,
  ARTICLE_TYPES,
  COLOURS,
} from './convert.js';
import { isFitReadyTop } from '../productImport/sizeTable.js';
import { hasFitMeasurements, mergeCatalogs, isDatasetProduct, isVerifiedProduct } from '../catalog.js';
import { predictFit } from '../fitPredict.js';

const ROW = {
  id: 15970,
  gender: 'Men',
  masterCategory: 'Apparel',
  subCategory: 'Topwear',
  articleType: 'Shirts',
  baseColour: 'Navy Blue',
  season: 'Fall',
  year: 2011,
  usage: 'Casual',
  productDisplayName: 'Turtle Check Men Navy Blue Shirt',
};

describe('데이터셋 변환', () => {
  test('상품명은 한국어(색 + 용도 + 종류), 원문은 originalName', () => {
    assert.equal(koreanName(ROW), '네이비 캐주얼 셔츠');
    assert.equal(koreanName({ ...ROW, articleType: 'Sports Shoes', usage: 'Sports', baseColour: 'White' }), '화이트 운동화');
    const p = datasetRowToProduct(ROW);
    assert.equal(p.display.name, '네이비 캐주얼 셔츠');
    assert.equal(p.originalName, 'Turtle Check Men Navy Blue Shirt');
    assert.equal(p.source, 'dataset');
    assert.equal(p.priceLabel, '예시 가격');
    assert.equal(p.measureLabel, '표준 실측(추정)');
    assert.equal(p.image, '/catalog/15970.jpg');
    assert.equal(p.colorHex, '#26324b');
    assert.deepEqual([p.season, p.usage, p.baseColour], ['Fall', 'Casual', 'Navy Blue']);
  });

  test('브랜드: 성별 단어 앞, 자주 함께 쓰이는 단어까지', () => {
    const names = [
      'Turtle Check Men Navy Blue Shirt',
      'Turtle Men Blue Shirt',
      'Turtle Men Black Shirt',
      'Turtle Men White Shirt',
      'United Colors of Benetton Men Blue Shirt',
      'United Colors Of Benetton Women Pink Top',
      'United Colors of Benetton Green Trouser',
      ...Array.from({ length: 5 }, (_, i) => `Red Tape Men Shoe ${i}`),
      ...Array.from({ length: 5 }, (_, i) => `Red Chief Men Sandal ${i}`),
      'Allen Solly Woman White Trousers',
      'Allen Solly Men Shirt',
    ];
    const count = buildPrefixCounter(names);
    assert.equal(extractBrand('Turtle Check Men Navy Blue Shirt', count), 'Turtle');
    assert.equal(extractBrand('United Colors Of Benetton Women Pink Top', count), 'United Colors Of Benetton');
    assert.equal(extractBrand('United Colors of Benetton Green Trouser', count), 'United Colors of Benetton');
    assert.equal(extractBrand('Red Tape Men Shoe 1', count), 'Red Tape');
    assert.equal(extractBrand('Red Chief Men Sandal 1', count), 'Red Chief');
    assert.equal(extractBrand('Allen Solly Woman White Trousers', count), 'Allen Solly');
  });

  test('가격·핏 타입은 id로 고정되고 종류별 범위 안', () => {
    for (const id of ['1', '15970', '59263', '99999']) {
      for (const [type, { price }] of Object.entries(ARTICLE_TYPES)) {
        const v = examplePrice(id, type);
        assert.ok(v >= price[0] && v <= price[1], `${type} ${v}`);
        assert.equal(v % 1000, 0);
        assert.equal(examplePrice(id, type), v);
      }
      assert.equal(assignFitType(id), assignFitType(id));
    }
    const fits = new Set(Array.from({ length: 200 }, (_, i) => assignFitType(String(i))));
    assert.deepEqual([...fits].sort(), ['oversized', 'regular', 'semi-over', 'slim']);
  });

  test('상의 표준 실측: S~XL, 핏 예측 4항목, 사이즈·핏이 클수록 커짐', () => {
    const regular = topSizes('Shirts', 'male', 'regular');
    assert.deepEqual(regular.map((s) => s.label), ['S', 'M', 'L', 'XL']);
    for (const s of regular) assert.ok(isFitReadyTop(s.measurements));
    for (let i = 1; i < 4; i++) {
      assert.ok(regular[i].measurements.chestHalf > regular[i - 1].measurements.chestHalf);
      assert.ok(regular[i].measurements.totalLength > regular[i - 1].measurements.totalLength);
    }
    const over = topSizes('Shirts', 'male', 'oversized');
    assert.ok(over[1].measurements.chestHalf > regular[1].measurements.chestHalf);
    assert.ok(over[1].measurements.shoulderWidth > regular[1].measurements.shoulderWidth);
    assert.ok(topSizes('Shirts', 'female', 'regular')[1].measurements.chestHalf < regular[1].measurements.chestHalf);
    // 반팔은 소매가 짧음
    assert.ok(topSizes('Tshirts', 'male', 'regular')[1].measurements.sleeveLength < 30);
  });

  test('하의 표준 실측 6항목, 신발은 mm 사이즈와 발볼', () => {
    const b = bottomSizes('Jeans', 'female', 'slim');
    assert.deepEqual(Object.keys(b[0].measurements).sort(), ['hemHalf', 'hipHalf', 'rise', 'thighHalf', 'totalLength', 'waistHalf']);
    assert.ok(bottomSizes('Jeans', 'female', 'oversized')[1].measurements.thighHalf > b[1].measurements.thighHalf);
    const men = shoeSizes('1', 'male');
    const women = shoeSizes('1', 'female');
    assert.equal(men.sizes[0].label, '250');
    assert.equal(men.sizes.at(-1).label, '290');
    assert.equal(women.sizes[0].measurements.lengthMm, 230);
    assert.ok(['normal', 'wide'].includes(men.width));
    const shoe = datasetRowToProduct({ ...ROW, articleType: 'Casual Shoes' });
    assert.equal(shoe.category, 'shoes');
    assert.equal(shoe.fitType, undefined);
  });

  test('가져올 줄: 남성·여성, 대상 종류만. 속옷·액세서리·전통 의상·아동복 제외', () => {
    assert.ok(isWantedRow(ROW));
    assert.equal(isWantedRow({ ...ROW, gender: 'Unisex' }), false);
    assert.equal(isWantedRow({ ...ROW, gender: 'Boys' }), false);
    assert.equal(isWantedRow({ ...ROW, articleType: 'Briefs' }), false);
    assert.equal(isWantedRow({ ...ROW, articleType: 'Watches' }), false);
    assert.equal(isWantedRow({ ...ROW, articleType: 'Lipstick' }), false);
    assert.equal(isWantedRow({ ...ROW, usage: 'Ethnic' }), false);
    assert.equal(isWantedRow({ ...ROW, productDisplayName: 'Palm Tree Girls Blue Shorts' }), false);
    assert.equal(isWantedRow({ ...ROW, productDisplayName: 'Puma Women Navy Baby Blue Floater' }), true);
  });

  test('층화 샘플링: 같은 시드면 같은 결과, 종류×성별이 고르게', () => {
    const rows = [];
    let id = 1;
    for (const t of ['Tshirts', 'Shirts', 'Jeans', 'Casual Shoes']) for (const g of ['Men', 'Women']) for (let i = 0; i < 30; i++) rows.push({ ...ROW, id: id++, articleType: t, gender: g });
    const targets = { top: 20, bottom: 10, shoes: 10 };
    const a = stratifiedSample(rows, { targets }).map((r) => r.id);
    const b = stratifiedSample([...rows].reverse(), { targets }).map((r) => r.id);
    assert.deepEqual(a, b);
    const picked = stratifiedSample(rows, { targets });
    const tops = picked.filter((r) => ['Tshirts', 'Shirts'].includes(r.articleType));
    assert.equal(tops.length, 20);
    assert.equal(tops.filter((r) => r.gender === 'Men').length, 10);
    assert.equal(tops.filter((r) => r.articleType === 'Shirts').length, 10);
    assert.notDeepEqual(stratifiedSample(rows, { targets, seed: 1 }).map((r) => r.id), a);
  });

  test('이미지 없는 줄(accept 실패)은 같은 종류·성별의 다음 후보로 바꾸고 나머지는 그대로', () => {
    const rows = [];
    let id = 1;
    for (const t of ['Tshirts', 'Shirts', 'Jeans', 'Casual Shoes']) for (const g of ['Men', 'Women']) for (let i = 0; i < 30; i++) rows.push({ ...ROW, id: id++, articleType: t, gender: g });
    const targets = { top: 20, bottom: 10, shoes: 10 };
    const original = stratifiedSample(rows, { targets });
    const missing = new Set([original[0].id, original[25].id, original[33].id]);
    const picked = stratifiedSample(rows, { targets, accept: (r) => !missing.has(r.id) });
    assert.equal(picked.length, original.length);
    assert.ok(picked.every((r) => !missing.has(r.id)));
    const kept = original.filter((r) => !missing.has(r.id));
    assert.ok(kept.every((r) => picked.some((p) => p.id === r.id)), '나머지 상품은 그대로');
    const added = picked.filter((p) => !original.some((r) => r.id === p.id));
    const key = (r) => `${r.articleType}|${r.gender}`;
    assert.deepEqual(added.map(key).sort(), original.filter((r) => missing.has(r.id)).map(key).sort(), '같은 종류·성별로 대체');
  });

  test('모든 색상에 hex가 있음', () => {
    for (const [name, [ko, hex]] of Object.entries(COLOURS)) {
      assert.ok(ko, name);
      assert.match(hex, /^#[0-9a-f]{6}$/i, name);
    }
  });
});

describe('public/catalog.json (npm run import:catalog 결과)', () => {
  const url = new URL('../../../public/catalog.json', import.meta.url);
  const has = existsSync(url);
  const catalog = has ? JSON.parse(readFileSync(url, 'utf8')) : { products: [] };

  test('상의 ~200 · 하의 ~120 · 신발 ~100, 남성·여성, 이미지 누락 0', { skip: !has && 'catalog.json 없음' }, () => {
    const ps = catalog.products;
    const group = (p) => (p.category === 'outer' ? 'top' : p.category);
    assert.equal(ps.filter((p) => group(p) === 'top').length, 200);
    assert.equal(ps.filter((p) => group(p) === 'bottom').length, 120);
    assert.equal(ps.filter((p) => group(p) === 'shoes').length, 100);
    assert.ok(ps.every((p) => p.source === 'dataset' && ['male', 'female'].includes(p.gender)));
    assert.equal(new Set(ps.map((p) => p.id)).size, ps.length);
    const missing = ps.filter((p) => !existsSync(new URL(`../../../public${p.image}`, import.meta.url)));
    assert.equal(missing.length, 0);
    assert.match(catalog.attribution, /Fashion Product Images Dataset \(Myntra, MIT License\)/);
  });

  test('이미지: JPEG, 긴 변 512px 이하이면서 작은 원본(80px)보다 큼, 전체 60MB 이하', { skip: !has && 'catalog.json 없음' }, async () => {
    const { default: sharp } = await import('sharp');
    let total = 0;
    for (const p of catalog.products) {
      const file = fileURLToPath(new URL(`../../../public${p.image}`, import.meta.url));
      const m = await sharp(file).metadata();
      assert.equal(m.format, 'jpeg', p.image);
      const long = Math.max(m.width, m.height);
      assert.ok(long <= 512 && long >= 256, `${p.image} ${m.width}x${m.height}`);
      total += statSync(file).size;
    }
    assert.ok(total <= 60 * 1024 * 1024, `${(total / 1024 / 1024).toFixed(1)}MB`);
  });

  test('샘플 상의 5개는 3D 마네킹 렌더 이미지가 있고, 샘플 하의는 없음', () => {
    const products = JSON.parse(readFileSync(new URL('../../../data/products.json', import.meta.url), 'utf8')).products;
    const samples = products.filter((p) => p.source === 'sample');
    assert.equal(samples.length, 5);
    for (const p of samples) {
      assert.equal(p.image, `/samples/${p.id}.jpg`);
      assert.ok(existsSync(new URL(`../../../public${p.image}`, import.meta.url)), p.image);
    }
    assert.ok(!products.some((p) => p.id === 'sample-bottom-001'));
  });

  test('상의는 모두 핏 예측 대상이고 예측이 돌아감', { skip: !has && 'catalog.json 없음' }, () => {
    const body = { shoulderWidth: 45, chestCirc: 94, torsoLength: 46, armLength: 57, armCirc: 29 };
    for (const p of catalog.products.filter((x) => x.category === 'top' || x.category === 'outer')) {
      assert.ok(hasFitMeasurements(p), p.id);
      const r = predictFit(body, p.sizes[1].measurements);
      assert.equal(r.parts.find((x) => x.part === 'sleeveWidth').status, 'unknown');
    }
  });

  test('products.json과 합치면 실측 확인 상품이 앞, 같은 id는 하나만', () => {
    const merged = mergeCatalogs(
      { products: [{ id: 'a', source: 'sample' }, { id: 'c', source: 'collected' }] },
      { products: [{ id: 'd1', source: 'dataset' }, { id: 'a', source: 'dataset' }] },
    ).products;
    assert.deepEqual(merged.map((p) => p.id), ['c', 'a', 'd1']);
    assert.ok(isVerifiedProduct(merged[0]));
    assert.ok(isDatasetProduct(merged[2]));
    assert.equal(merged.find((p) => p.id === 'a').source, 'sample');
  });
});
