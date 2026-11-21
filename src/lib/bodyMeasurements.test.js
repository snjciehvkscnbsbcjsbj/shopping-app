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
  viewBoxFor,
  bodyLandmarks,
  RULER_EXTRA,
  FLOOR_Y,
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
  const shapes = [
    { muscleMass: 'low', bodyFat: 'lean', torsoDepth: 'thin' },
    { muscleMass: 'normal', bodyFat: 'normal', torsoDepth: 'normal' },
    { muscleMass: 'muscular', bodyFat: 'chubby', torsoDepth: 'thick' },
  ];
  const garments = [TEE, { ...TEE, shoulderWidth: 38, chestHalf: 40, sleeveLength: 64, sleeveWidth: 14 }, { ...TEE, shoulderWidth: 60, chestHalf: 66 }];
  for (const gender of ['male', 'female']) {
    for (const shape of shapes) {
      const body = computeMeasurements(axesData, { ...defaultBodyInput(axesData, gender), ...shape });
      for (const garment of garments) {
        for (const structure of ['soft', 'structured']) {
          const opts = { gender, ...shape, structure };
          const g = garmentShapes(body, 170, garment, opts);
          const fit = predictFit(body, garment);
          const json = JSON.stringify([mannequinShapes(body, 170, opts), g.panel, g.sleeves, g.sleeveOutlines, garmentWrinkles(g, fit), fitLabels(g, fit, { fontSize: 5 })]);
          assert.ok(!json.includes('NaN'), `${gender} ${JSON.stringify(shape)} ${structure}`);
        }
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
  for (const fontSize of [3.4, 6]) {
    const labels = fitLabels(garmentShapes(MALE, 174, garment), predictFit(MALE, garment), { fontSize });
    assert.equal(labels.length, 5);
    for (const side of [1, -1]) {
      const boxes = labels.filter((l) => Math.sign(l.box.x) === side).map((l) => l.box).sort((a, b) => a.y - b.y);
      for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].y - boxes[i - 1].y >= boxes[i - 1].height);
    }
    // 글자가 커지면 상자도 커짐, 상자는 캔버스 안
    const vb = viewBoxFor(174);
    for (const l of labels) {
      assert.ok(l.box.height > fontSize);
      assert.ok(l.box.x >= vb.x && l.box.x + l.box.width <= vb.x + vb.width, `${l.text} 캔버스 밖`);
    }
  }
});

test('캔버스: 눈금은 0 ~ 키+15cm, 마네킹이 캔버스 높이의 85% 이상', () => {
  for (const h of [150, 174, 195]) {
    const vb = viewBoxFor(h);
    assert.ok(vb.y <= FLOOR_Y - h - RULER_EXTRA, '키+15cm 눈금이 보임');
    assert.ok(h / vb.height >= 0.85, `${h}cm: ${(h / vb.height).toFixed(2)}`);
  }
});

test('체형 단계가 모양에 크게 반영됨: 통통 → 배·옆구리, 두꺼움 → 가슴·등 폭, 근육질 → 어깨·팔·가슴', () => {
  const base = defaultBodyInput(axesData, 'male');
  const lm = (patch) => {
    const input = { ...base, ...patch };
    return bodyLandmarks(computeMeasurements(axesData, input), 174, input);
  };
  const normal = lm({});
  const chubby = lm({ bodyFat: 'chubby' });
  assert.ok(chubby.waistX - normal.waistX > 2.5, '허리 폭(한쪽) 2.5cm 이상 증가');
  assert.ok(chubby.loveX > chubby.hipX, '옆구리가 골반보다 튀어나옴');
  const thick = lm({ torsoDepth: 'thick' });
  assert.ok(thick.chestX - normal.chestX > 1.5 && thick.armpitX - normal.armpitX > 1.5, '가슴·등 폭 증가');
  const mus = lm({ muscleMass: 'muscular' });
  assert.ok(mus.armHalf(0) / normal.armHalf(0) > 1.2, '어깨(삼각근) 볼륨 20% 이상');
  assert.ok(mus.armHalf(0.3 * mus.armLength) / normal.armHalf(0.3 * normal.armLength) > 1.2, '이두 볼륨 20% 이상');
  assert.ok(mus.chestX > normal.chestX);
});

test('어깨 구조: soft는 몸 경사를 따라 내려가고, structured는 수평으로 서서 넓으면 몸 밖으로 각지게', () => {
  const wide = { ...TEE, shoulderWidth: 55 };
  const soft = garmentShapes(MALE, 174, wide, { structure: 'soft' }).frame;
  const hard = garmentShapes(MALE, 174, wide, { structure: 'structured' }).frame;
  // soft: 솔기가 팔 위로 흘러내림 (어깨 끝점보다 아래, 몸 어깨 근처)
  assert.ok(soft.SP.y > soft.L.shoulderY + 3);
  assert.ok(!soft.SP.corner);
  // structured: 솔기점이 옷 어깨 끝(27.5cm)에 각지게, 목옆점과 거의 같은 높이
  assert.equal(hard.SP.x, 27.5);
  assert.ok(hard.SP.corner);
  assert.ok(hard.SP.y - hard.NS.y < 2.5, '거의 수평');
  assert.ok(hard.SP.y < soft.L.shoulderY, '몸 어깨보다 위로 서 있음');
});

test('soft 드롭 숄더는 솔기 아래 처짐 주름, structured는 없음', () => {
  const wide = { ...TEE, shoulderWidth: 56 };
  const fit = predictFit(MALE, wide);
  const soft = garmentWrinkles(garmentShapes(MALE, 174, wide, { structure: 'soft' }), fit).sleeves.length;
  const hard = garmentWrinkles(garmentShapes(MALE, 174, wide, { structure: 'structured' }), fit).sleeves.length;
  assert.ok(soft > hard);
});
