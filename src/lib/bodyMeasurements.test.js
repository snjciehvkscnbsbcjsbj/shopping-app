import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeMeasurements, defaultBodyInput } from './bodyMeasurements.js';
import {
  mannequinShapes,
  garmentShapes,
  garmentWrinkles,
  fitLabels,
  EASE_TO_SIDE,
  FABRIC,
  LABEL,
} from './mannequinGeometry.js';
import { predictFit } from './fitPredict.js';

const axesData = JSON.parse(readFileSync(new URL('../../data/bodyAxes.json', import.meta.url)));

test('bodyAxes.json에 적힌 계산 예시와 결과가 같음', () => {
  assert.deepEqual(computeMeasurements(axesData, axesData.example.input), axesData.example.output);
});

test('기본 선택(보통 × 기준 키)은 성별 base 치수 그대로', () => {
  for (const gender of Object.keys(axesData.genders)) {
    assert.deepEqual(computeMeasurements(axesData, defaultBodyInput(axesData, gender)), axesData.genders[gender].base);
  }
});

test('축 단계가 치수를 올바른 방향으로 바꿈', () => {
  const base = defaultBodyInput(axesData, 'male');
  const m = (patch) => computeMeasurements(axesData, { ...base, ...patch });
  assert.ok(m({ shoulderFrame: 'wide' }).shoulderWidth > m({ shoulderFrame: 'narrow' }).shoulderWidth);
  assert.ok(m({ bodyFat: 'chubby' }).waistCirc > m({ bodyFat: 'lean' }).waistCirc);
  assert.ok(m({ muscleMass: 'muscular' }).armCirc > m({ muscleMass: 'low' }).armCirc);
  assert.ok(m({ headSize: 'large' }).headRatio > m({ headSize: 'small' }).headRatio);
  assert.ok(m({ torsoLength: 'long' }).torsoLength > m({ torsoLength: 'short' }).torsoLength);
});

test('키 범위를 벗어나면 범위 안으로 자름', () => {
  const tooTall = computeMeasurements(axesData, { ...defaultBodyInput(axesData, 'male'), height: 300 });
  const max = computeMeasurements(axesData, { ...defaultBodyInput(axesData, 'male'), height: axesData.height.max });
  assert.deepEqual(tooTall, max);
});

const MALE = computeMeasurements(axesData, defaultBodyInput(axesData, 'male')); // 어깨 45, 가슴 96
const TEE = { shoulderWidth: 50, chestHalf: 56, totalLength: 70, sleeveLength: 22, sleeveWidth: 21 };

test('마네킹/옷/주름/라벨 좌표에 NaN이 없음 (여러 체형 × 여러 옷)', () => {
  for (const gender of ['male', 'female']) {
    for (const muscular of [false, true]) {
      const body = computeMeasurements(axesData, { ...defaultBodyInput(axesData, gender), muscleMass: muscular ? 'muscular' : 'normal' });
      for (const garment of [TEE, { ...TEE, shoulderWidth: 38, chestHalf: 40, sleeveLength: 64, sleeveWidth: 14 }]) {
        const g = garmentShapes(body, 170, garment, { gender, muscular });
        const fit = predictFit(body, garment);
        const json = JSON.stringify([mannequinShapes(body, 170, { gender, muscular }), g.panel, g.sleeves, garmentWrinkles(g, fit), fitLabels(g, fit)]);
        assert.ok(!json.includes('NaN'), `${gender} muscular=${muscular}`);
      }
    }
  }
});

test('옷 어깨가 몸보다 넓으면 솔기가 팔 위로 (옷어깨−몸어깨)/2 내려감, 좁으면 어깨 경사 위', () => {
  const drop = garmentShapes(MALE, 174, { ...TEE, shoulderWidth: 55 }).frame;
  assert.equal(drop.dropD, 5);
  assert.ok(drop.SP.y > drop.L.shoulderY + 3, '드롭 숄더 솔기는 어깨 끝점보다 아래');
  const narrow = garmentShapes(MALE, 174, { ...TEE, shoulderWidth: 42 }).frame;
  assert.equal(narrow.SP.x, 21);
  assert.ok(narrow.SP.y < narrow.L.shoulderY, '좁은 어깨 솔기는 어깨 경사 위');
});

test('가슴 여유가 있으면 옆선이 몸에서 떨어지고, 없으면 몸에 밀착', () => {
  const loose = garmentShapes(MALE, 174, { ...TEE, chestHalf: 58 }).frame; // 여유 20
  assert.ok(Math.abs(loose.sideAt(loose.L.chestY) - (loose.L.chestX + 20 * EASE_TO_SIDE)) < 1e-9);
  const tight = garmentShapes(MALE, 174, { ...TEE, chestHalf: 46 }).frame; // 여유 −4
  assert.ok(Math.abs(tight.sideAt(tight.L.chestY) - (tight.L.chestX + FABRIC)) < 1e-9);
});

test('총장은 목뒤점에서 그대로 내려간 길이', () => {
  const a = garmentShapes(MALE, 174, TEE).frame;
  const b = garmentShapes(MALE, 174, { ...TEE, totalLength: 80 }).frame;
  assert.ok(Math.abs(a.hemY - a.L.neckBaseY - 70) < 1e-9);
  assert.ok(Math.abs(b.hemY - a.hemY - 10) < 1e-9);
});

test('주름 개수는 정도에 비례 (여유가 클수록 많음)', () => {
  const n = (chestHalf) => {
    const garment = { ...TEE, shoulderWidth: 45, chestHalf }; // 어깨는 적당으로 고정해 가슴 주름만 셈
    return garmentWrinkles(garmentShapes(MALE, 174, garment), predictFit(MALE, garment)).panel.length;
  };
  assert.equal(n(54), 0); // 여유 12: 적당
  assert.ok(n(58) < n(66)); // 여유 20 < 36
});

test('핏 라벨은 다섯 부위, 같은 쪽 칸에서 겹치지 않음', () => {
  const garment = { ...TEE, shoulderWidth: 40, chestHalf: 46 };
  const labels = fitLabels(garmentShapes(MALE, 174, garment), predictFit(MALE, garment));
  assert.equal(labels.length, 5);
  for (const side of [1, -1]) {
    const ys = labels.filter((l) => Math.sign(l.box.x) === side).map((l) => l.box.y).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] >= LABEL.height);
  }
});
