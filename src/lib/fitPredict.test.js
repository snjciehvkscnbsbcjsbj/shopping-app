import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  predictFit,
  recommendSize,
  classify,
  effectiveSleeveLength,
  josa,
  FIT,
  FIT_THRESHOLDS,
  IDEAL_LENGTH_OFFSET,
} from './fitPredict.js';
import { computeMeasurements, defaultBodyInput } from './bodyMeasurements.js';

const readJson = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url)));
const axesData = readJson('../../data/bodyAxes.json');
const sampleTop = readJson('../../data/products.json').products.find((p) => p.id === 'sample-top-001');

// 기준 체형: 남성 174cm 모든 축 보통
const BODY = { shoulderWidth: 45, chestCirc: 96, waistCirc: 82, armCirc: 30, armLength: 59, torsoLength: 47, headRatio: 0.133 };

// 기준 체형에 모든 부위가 '적당'인 긴팔 상의
const FITTED_LONG = {
  shoulderWidth: 45, // diff 0
  chestHalf: 53, // 106 - 96 = 10
  totalLength: 47 + IDEAL_LENGTH_OFFSET, // diff 0
  sleeveLength: 60, // 소매 끝 = 60, 권장 = 59 + 1
  sleeveWidth: 20, // 40 - 30 = 10
};

const statusOf = (result) => Object.fromEntries(result.parts.map((p) => [p.part, p.status]));

describe('classify', () => {
  test('경계값은 적당으로 판정', () => {
    const t = { tight: -1, loose: 3 };
    assert.equal(classify(-1, t), FIT.FIT);
    assert.equal(classify(3, t), FIT.FIT);
    assert.equal(classify(-1.1, t), FIT.TIGHT);
    assert.equal(classify(3.1, t), FIT.LOOSE);
  });
});

describe('predictFit', () => {
  test('잘 맞는 옷은 다섯 부위 모두 적당', () => {
    const r = predictFit(BODY, FITTED_LONG);
    assert.deepEqual(Object.values(statusOf(r)), Array(5).fill(FIT.FIT));
    assert.equal(r.sleeveType, 'long');
    assert.equal(r.summary, '전체적으로 잘 맞아요.');
  });

  test('부위 순서와 라벨이 고정되어 있음', () => {
    const r = predictFit(BODY, FITTED_LONG);
    assert.deepEqual(r.parts.map((p) => p.label), ['어깨', '가슴', '총장', '소매길이', '소매통']);
  });

  test('작은 옷은 가슴·소매통이 끼임, 문장에 차이 cm가 들어감', () => {
    const r = predictFit(BODY, { ...FITTED_LONG, chestHalf: 49, sleeveWidth: 17 }); // 여유 2cm, 4cm
    const s = statusOf(r);
    assert.equal(s.chest, FIT.TIGHT);
    assert.equal(s.sleeveWidth, FIT.TIGHT);
    const chest = r.parts.find((p) => p.part === 'chest');
    assert.equal(chest.diff, 2);
    assert.match(chest.message, /^가슴: .*2cm/);
    assert.equal(r.summary, '가슴·소매통이 껴요.');
  });

  test('어깨가 넓은 오버핏은 어깨 여유 + 소매가 그만큼 내려옴', () => {
    const garment = { ...FITTED_LONG, shoulderWidth: 55 };
    assert.equal(effectiveSleeveLength(BODY.shoulderWidth, garment), 65);
    const s = statusOf(predictFit(BODY, garment));
    assert.equal(s.shoulder, FIT.LOOSE);
    assert.equal(s.sleeveLength, FIT.LOOSE);
  });

  test('짧은 총장은 끼임(짧음), 긴 총장은 여유(김)로 판정', () => {
    const short = predictFit(BODY, { ...FITTED_LONG, totalLength: 60 });
    const long = predictFit(BODY, { ...FITTED_LONG, totalLength: 80 });
    assert.equal(statusOf(short).length, FIT.TIGHT);
    assert.match(short.parts[2].message, /짧아/);
    assert.equal(statusOf(long).length, FIT.LOOSE);
    assert.match(long.parts[2].message, /길어/);
  });

  test('반팔은 팔길이가 아니라 반팔 권장 위치와 비교', () => {
    const r = predictFit(BODY, { ...FITTED_LONG, sleeveLength: 22 });
    assert.equal(r.sleeveType, 'short');
    assert.equal(statusOf(r).sleeveLength, FIT.FIT);
    assert.match(r.parts[3].message, /반팔/);
  });

  test('신축성 있는 원단은 가슴 끼임 기준이 완화됨', () => {
    const garment = { ...FITTED_LONG, chestHalf: 50 }; // 여유 4cm (< 6 끼임)
    assert.equal(statusOf(predictFit(BODY, garment)).chest, FIT.TIGHT);
    assert.equal(statusOf(predictFit(BODY, garment, { stretch: 'medium' })).chest, FIT.FIT); // 기준 6-3=3
  });

  test('판정 기준을 옵션으로 바꿀 수 있음', () => {
    const strict = { ...FIT_THRESHOLDS, chest: { tight: 12, loose: 20 } };
    assert.equal(statusOf(predictFit(BODY, FITTED_LONG, { thresholds: strict })).chest, FIT.TIGHT);
  });

  test('정도(severity)는 적당이면 0, 경계에서 멀수록 커지고 1을 넘지 않음', () => {
    const sev = (chestHalf) => predictFit(BODY, { ...FITTED_LONG, chestHalf }).parts.find((p) => p.part === 'chest').severity;
    assert.equal(sev(53), 0);
    assert.ok(sev(57.5) > 0 && sev(57.5) < sev(60)); // 여유 19 vs 24
    assert.equal(sev(80), 1);
  });

  test('라벨(tag)은 길이 항목을 짧음/김으로 표시', () => {
    const tags = predictFit(BODY, { ...FITTED_LONG, totalLength: 60, sleeveLength: 70 }).parts.map((p) => p.tag);
    assert.ok(tags.includes('총장 짧음'));
    assert.ok(tags.includes('소매 김'));
  });

  test('끼임과 여유가 섞이면 요약에 둘 다 나옴', () => {
    const r = predictFit(BODY, { ...FITTED_LONG, chestHalf: 48, totalLength: 80 });
    assert.equal(r.summary, '가슴이 끼고, 총장에 여유가 있어요.');
  });
});

describe('recommendSize (예시 상품)', () => {
  test('기준 체형에는 다섯 부위가 모두 적당한 S 추천', () => {
    assert.equal(recommendSize(BODY, sampleTop), 'S');
  });

  test('큰 체형은 더 큰 사이즈, 품절(XL)은 피함', () => {
    const big = computeMeasurements(axesData, {
      ...defaultBodyInput(axesData, 'male'),
      height: 185,
      shoulderFrame: 'wide',
      torsoDepth: 'thick',
      bodyFat: 'chubby',
      muscleMass: 'muscular',
    });
    assert.equal(recommendSize(big, sampleTop), 'L');
  });
});

describe('josa', () => {
  test('받침 유무에 따라 조사 선택', () => {
    assert.equal(josa('가슴', '이', '가'), '가슴이');
    assert.equal(josa('소매통', '이', '가'), '소매통이');
    assert.equal(josa('어깨', '이', '가'), '어깨가');
  });
});

describe('샘플 상품 데이터', () => {
  const products = readJson('../../data/products.json').products;
  const tops = products.filter((p) => p.category === 'top' && p.source === 'sample'); // 직접 등록한 상품(collected)은 제외
  test('상의는 S~XL 실측 5개 항목과 어깨 구조를 가짐', () => {
    assert.ok(tops.length >= 5);
    for (const p of tops) {
      assert.equal(p.source, 'sample');
      assert.ok(['soft', 'structured'].includes(p.shoulderStructure), p.id);
      assert.deepEqual(p.sizes.map((s) => s.label), ['S', 'M', 'L', 'XL'], p.id);
      for (const s of p.sizes) {
        for (const k of ['shoulderWidth', 'chestHalf', 'totalLength', 'sleeveLength', 'sleeveWidth']) {
          assert.equal(typeof s.measurements[k], 'number', `${p.id} ${s.label} ${k}`);
        }
      }
      // 사이즈가 커질수록 가슴단면·총장이 커짐
      for (let i = 1; i < p.sizes.length; i++) {
        assert.ok(p.sizes[i].measurements.chestHalf > p.sizes[i - 1].measurements.chestHalf, p.id);
        assert.ok(p.sizes[i].measurements.totalLength > p.sizes[i - 1].measurements.totalLength, p.id);
      }
    }
    assert.equal(tops.filter((p) => p.shoulderStructure === 'structured').length, 1);
  });
});
