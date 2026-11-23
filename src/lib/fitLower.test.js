import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveBody, computeMeasurements, defaultBodyInput, estimateFootWidth, LOWER_BODY_KEYS } from './bodyMeasurements.js';
import {
  predictBottomFit,
  predictAllBottomSizes,
  recommendBottomSize,
  bottomScore,
  predictShoeFit,
  shoeKind,
  FULL_LENGTH_OFFSET,
  KNEE_RATIO,
  FIT,
} from './fitPredict.js';
import { DEMO_PROFILE } from './shop/userData.js';

const axes = JSON.parse(readFileSync(new URL('../../data/bodyAxes.json', import.meta.url)));
const catalog = JSON.parse(readFileSync(new URL('../../public/catalog.json', import.meta.url))).products;
const male = resolveBody(axes, defaultBodyInput(axes, 'male')).body;

const part = (r, p) => r.parts.find((x) => x.part === p);

describe('체형 프로필: 하체·발', () => {
  test('엉덩이·허벅지·인심·발 길이는 키와 축으로 추정', () => {
    for (const k of LOWER_BODY_KEYS) assert.equal(typeof male[k], 'number', k);
    assert.equal(male.footWidth, 'normal');
    const tall = computeMeasurements(axes, { ...defaultBodyInput(axes, 'male'), height: 190 });
    assert.ok(tall.inseam > male.inseam && tall.footLength > male.footLength, '키가 크면 다리·발도 김');
    const thick = computeMeasurements(axes, { ...defaultBodyInput(axes, 'male'), thigh: 'thick' });
    assert.ok(thick.thighCirc > male.thighCirc && thick.hipCirc > male.hipCirc);
    const shortTorso = computeMeasurements(axes, { ...defaultBodyInput(axes, 'male'), torsoLength: 'short' });
    assert.ok(shortTorso.inseam > male.inseam, '상체가 짧으면 다리가 김');
    assert.equal(estimateFootWidth(axes, { bodyFat: 'chubby' }), 'wide');
    // 하체 축은 '허벅지' 하나만 추가
    assert.equal(axes.axes.filter((a) => a.id === 'thigh').length, 1);
  });

  test('직접 입력이 추정보다 우선하고, 어느 쪽인지 표시', () => {
    const { body, source } = resolveBody(axes, defaultBodyInput(axes, 'male'), { footLength: '275', footWidth: 'wide', inseam: '', hipCirc: 'abc' });
    assert.equal(body.footLength, 275);
    assert.equal(body.footWidth, 'wide');
    assert.equal(source.footLength, 'manual');
    assert.equal(source.footWidth, 'manual');
    assert.equal(source.inseam, 'estimated', '빈 값은 추정 그대로');
    assert.equal(source.hipCirc, 'estimated', '숫자가 아니면 무시');
    assert.equal(resolveBody(axes, defaultBodyInput(axes, 'male'), { footLength: '9999' }).body.footLength, 320, '범위로 자름');
  });

  test('데모 계정에 하체·발 값이 들어 있음', () => {
    const { body, source } = resolveBody(axes, DEMO_PROFILE.input, DEMO_PROFILE.overrides);
    assert.equal(DEMO_PROFILE.input.thigh, 'thick');
    assert.equal(body.footLength, 270);
    assert.equal(body.footWidth, 'wide');
    assert.equal(source.inseam, 'estimated');
    assert.ok(body.thighCirc > male.thighCirc);
  });
});

describe('하의 핏 예측', () => {
  const regular = { waistHalf: 41, hipHalf: 52, thighHalf: 31, rise: 27, hemHalf: 19, totalLength: 101 };

  test('허리·엉덩이·허벅지·총장·밑위를 판정', () => {
    const r = predictBottomFit(male, regular, { articleType: 'Trousers' });
    assert.deepEqual(r.parts.map((p) => p.part), ['waist', 'hip', 'thigh', 'length', 'rise']);
    assert.ok(r.parts.every((p) => p.status === FIT.FIT), JSON.stringify(r.parts.map((p) => [p.part, p.diff])));
    const tight = predictBottomFit(male, { ...regular, waistHalf: 37, thighHalf: 26 }, {});
    assert.equal(part(tight, 'waist').status, FIT.TIGHT);
    assert.equal(part(tight, 'thigh').status, FIT.TIGHT);
  });

  test('총장은 인심 기준: 길기만 하면 "기장 수선 추천"이고 감점은 작음', () => {
    const ideal = male.inseam - FULL_LENGTH_OFFSET + regular.rise;
    const long = predictBottomFit(male, { ...regular, totalLength: ideal + 8 }, { articleType: 'Jeans' });
    const len = part(long, 'length');
    assert.equal(len.status, FIT.LOOSE);
    assert.equal(len.statusLabel, '수선');
    assert.equal(len.tag, '기장 수선 추천');
    assert.match(len.message, /수선/);
    const short = predictBottomFit(male, { ...regular, totalLength: ideal - 9 }, { articleType: 'Jeans' });
    assert.equal(part(short, 'length').status, FIT.TIGHT);
    assert.ok(bottomScore(long.parts) < 1 && bottomScore(short.parts) >= 3, '긴 기장 감점 < 짧은 기장 감점');
  });

  test('반바지는 무릎 위치 기준', () => {
    const knee = male.inseam * KNEE_RATIO;
    const shorts = (inseamLen) => predictBottomFit(male, { ...regular, totalLength: inseamLen + regular.rise }, { articleType: 'Shorts' });
    assert.equal(part(shorts(knee - 8), 'length').status, FIT.FIT);
    assert.equal(part(shorts(knee - 8), 'length').tag, '무릎 위 적당');
    assert.equal(part(shorts(knee + 3), 'length').tag, '무릎 덮음');
    assert.equal(part(shorts(knee - 26), 'length').status, FIT.TIGHT);
  });

  test('와이드는 엉덩이·허벅지 여유를 디자인으로 봄, 트레이닝 팬츠 허리는 고무줄', () => {
    const wide = { ...regular, hipHalf: 58, thighHalf: 37 };
    assert.equal(part(predictBottomFit(male, wide, { fitType: 'regular' }), 'thigh').status, FIT.LOOSE);
    assert.equal(part(predictBottomFit(male, wide, { fitType: 'oversized' }), 'thigh').status, FIT.FIT);
    const small = { ...regular, waistHalf: 38 };
    assert.equal(part(predictBottomFit(male, small, { articleType: 'Jeans' }), 'waist').status, FIT.TIGHT);
    assert.equal(part(predictBottomFit(male, small, { articleType: 'Track Pants' }), 'waist').status, FIT.FIT);
  });

  test('실측이 빠진 항목은 정보 없음, 사이즈별 결과와 추천 사이즈', () => {
    const r = predictBottomFit(male, { waistHalf: 41, totalLength: 101 }, {});
    assert.equal(part(r, 'hip').status, FIT.UNKNOWN);
    assert.equal(part(r, 'thigh').status, FIT.UNKNOWN);
    const jeans = catalog.find((p) => p.articleType === 'Jeans' && p.gender === 'male' && p.fitType === 'regular') ?? catalog.find((p) => p.articleType === 'Jeans');
    const all = predictAllBottomSizes(male, jeans);
    assert.deepEqual(all.map((x) => x.size), ['S', 'M', 'L', 'XL']);
    assert.ok(jeans.sizes.some((s) => s.label === recommendBottomSize(male, jeans)));
    const demo = resolveBody(axes, DEMO_PROFILE.input, DEMO_PROFILE.overrides).body;
    // 허리·허벅지가 큰 데모 체형은 보통 체형보다 큰 사이즈를 추천받음
    const order = ['S', 'M', 'L', 'XL'];
    assert.ok(order.indexOf(recommendBottomSize(demo, jeans)) >= order.indexOf(recommendBottomSize(male, jeans)));
  });
});

describe('신발 핏 예측', () => {
  const sneaker = { id: 's', category: 'shoes', articleType: 'Casual Shoes', sizes: [250, 255, 260, 265, 270, 275, 280].map((mm) => ({ label: String(mm), measurements: { lengthMm: mm } })) };

  test('발 길이 + 여유(운동화 5~10mm, 구두 3~7mm)로 추천', () => {
    const body = { ...male, footLength: 262, footWidth: 'normal' };
    const r = predictShoeFit(body, sneaker);
    assert.equal(r.kind, 'sneakers');
    assert.deepEqual(r.allowance, [5, 10]);
    assert.equal(r.recommended, '270'); // 262+5 이상 중 가장 작은 사이즈
    assert.equal(r.sizes.find((x) => x.size === '260').status, FIT.TIGHT);
    assert.equal(r.sizes.find((x) => x.size === '280').status, FIT.LOOSE);
    const formal = predictShoeFit(body, { ...sneaker, articleType: 'Formal Shoes' });
    assert.deepEqual(formal.allowance, [3, 7]);
    assert.equal(formal.recommended, '265');
    assert.equal(shoeKind('Heels'), 'formal');
    assert.equal(shoeKind('Sandals'), 'sandal');
  });

  test('발볼 넓음이면 반 사이즈 업 권장(발볼 넓은 제품은 제외)', () => {
    const wideFoot = { ...male, footLength: 262, footWidth: 'wide' };
    const r = predictShoeFit(wideFoot, sneaker);
    assert.equal(r.upSize, '275');
    assert.match(r.advice[0], /반 사이즈 업\(275\)/);
    const wideShoe = predictShoeFit(wideFoot, { ...sneaker, shoeWidth: 'wide' });
    assert.equal(wideShoe.upSize, null);
    assert.match(wideShoe.advice[0], /원래 사이즈/);
    assert.deepEqual(predictShoeFit({ ...male, footLength: 262, footWidth: 'normal' }, sneaker).advice, []);
  });

  test('맞는 사이즈가 없으면 가장 가까운 사이즈와 작음/큼', () => {
    const big = predictShoeFit({ ...male, footLength: 300 }, sneaker);
    assert.equal(big.best.status, FIT.TIGHT);
    assert.equal(big.recommended, '280');
    const small = predictShoeFit({ ...male, footLength: 220 }, sneaker);
    assert.equal(small.best.status, FIT.LOOSE);
    assert.equal(small.recommended, '250');
    assert.equal(predictShoeFit({ ...male, footLength: undefined }, sneaker), null);
  });
});
