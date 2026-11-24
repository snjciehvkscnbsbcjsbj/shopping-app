// 마네킹 손(손목 아래 단순한 손으로 교체)과 하체(엉덩이·허벅지 둘레가 3D 다리 모양에 반영) 테스트.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeMeasurements, defaultBodyInput } from '../bodyMeasurements.js';
import { readMannequinGlb } from './glb.js';
import { prepareModel, lowerGirths } from './mannequin.js';
import { buildBodyMesh, buildBottomMesh, cachedFit } from './buildMeshes.js';
import { handFrame, HAND_CUT } from './hands.js';
import { slicePoints } from './meshSection.js';
import { bottomSizes } from '../datasetCatalog/convert.js';

const axesData = JSON.parse(readFileSync(new URL('../../../data/bodyAxes.json', import.meta.url)));
const models = {};
for (const g of ['male', 'female']) {
  const buf = readFileSync(new URL(`../../../public/models/${g}.glb`, import.meta.url));
  models[g] = prepareModel(await readMannequinGlb(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
}
const setup = (gender, patch = {}) => {
  const input = { ...defaultBodyInput(axesData, gender), ...patch };
  const body = computeMeasurements(axesData, input);
  return { input, body, fit: cachedFit(models[gender], body, input.height, input) };
};

// ───────── 손 ─────────

for (const gender of ['male', 'female']) {
  test(`손(${gender}): 손목 아래 원본 손은 빼고 마네킹 손을 붙임, NaN 없음, 손끝 높이 자연스러움`, () => {
    const { input, body, fit } = setup(gender);
    const model = models[gender];
    const r = buildBodyMesh(model, { body, height: input.height, shape: input });
    const { positions: P, indices: I } = r.mesh;
    assert.ok(P.every(Number.isFinite));
    for (let k = 0; k < I.length; k++) assert.ok(I[k] < P.length / 3);
    // 남은 원본 삼각형은 손목 평면 너머로 가지 않음
    const F = handFrame(model, fit.positions);
    const used = new Uint8Array(model.n);
    for (let k = 0; k < I.length; k++) if (I[k] < model.n) used[I[k]] = 1;
    let beyond = 0;
    for (let i = 0; i < model.n; i++) {
      if (!used[i] || !model.seg[i]) continue;
      const q = [Math.abs(P[i * 3]) - F.cw[0], P[i * 3 + 1] - F.cw[1], P[i * 3 + 2] - F.cw[2]];
      if (Math.hypot(...q) < 0.2 * input.height && q[0] * F.u[0] + q[1] * F.u[1] + q[2] * F.u[2] > HAND_CUT + 0.01) beyond++;
    }
    assert.equal(beyond, 0);
    // 새 손: 정점이 있고, 손끝(가장 낮은 점)은 키의 36~47% 높이(엉덩이 아래 ~ 허벅지 중간)
    const handStart = model.n + 0; // 잘라서 생긴 정점 뒤에 손 메시가 붙음
    let minY = Infinity, count = 0;
    for (let i = handStart; i < P.length / 3; i++) {
      const q = [Math.abs(P[i * 3]) - F.cw[0], P[i * 3 + 1] - F.cw[1], P[i * 3 + 2] - F.cw[2]];
      if (Math.hypot(...q) > 30) continue;
      count++;
      minY = Math.min(minY, P[i * 3 + 1]);
    }
    assert.ok(count > 1000, `손 정점 ${count}`);
    assert.ok(minY > 0.36 * input.height && minY < 0.47 * input.height, `손끝 ${minY.toFixed(1)} / 키 ${input.height}`);
    // 비교용(meshHands): 원본 그대로
    const orig = buildBodyMesh(model, { body, height: input.height, shape: { ...input, meshHands: true } });
    assert.equal(orig.mesh.indices.length, model.indices.length);
  });
}

test('손이 허벅지를 뚫지 않음(팔 내림 자세에서 손 메시와 다리 사이가 떨어짐)', () => {
  for (const gender of ['male', 'female']) {
    const { input, body } = setup(gender);
    const model = models[gender];
    const r = buildBodyMesh(model, { body, height: input.height, shape: input });
    const P = r.mesh.positions;
    // 손 높이 띠에서: 손 메시(x > 0)의 가장 안쪽 x > 같은 높이 몸(다리) 단면의 가장 바깥 x
    let worst = Infinity;
    for (let y = 0.4 * input.height; y < 0.5 * input.height; y += 1) {
      let handMin = Infinity;
      for (let i = model.n; i < P.length / 3; i++) if (P[i * 3] > 5 && Math.abs(P[i * 3 + 1] - y) < 0.5) handMin = Math.min(handMin, P[i * 3]);
      if (handMin === Infinity) continue;
      const pts = slicePoints(r.mesh.positions.subarray(0, model.n * 3), model.torsoTris, y, (x) => x > 0);
      let bodyMax = 0;
      for (let k = 0; k < pts.length; k += 2) bodyMax = Math.max(bodyMax, pts[k]);
      worst = Math.min(worst, handMin - bodyMax);
    }
    assert.ok(worst > 0, `${gender}: 손과 허벅지 간격 ${worst.toFixed(2)}cm`);
  }
});

// ───────── 하체 ─────────

test('허벅지 얇음/보통/두꺼움: 만든 몸을 재면 허벅지·엉덩이 둘레가 치수 표 값, 단계마다 굵어짐', () => {
  for (const gender of ['male', 'female']) {
    const prev = { thigh: 0, hip: 0 };
    for (const thigh of ['thin', 'normal', 'thick']) {
      const { body, fit } = setup(gender, { thigh });
      const g = lowerGirths(models[gender], fit.positions, fit.L);
      assert.ok(Math.abs(g.thighCirc - body.thighCirc) < 0.6, `${gender} ${thigh} 허벅지 ${g.thighCirc.toFixed(1)} / ${body.thighCirc}`);
      assert.ok(Math.abs(g.hipCirc - body.hipCirc) < 0.8, `${gender} ${thigh} 엉덩이 ${g.hipCirc.toFixed(1)} / ${body.hipCirc}`);
      assert.ok(g.thighCirc > prev.thigh && g.hipCirc > prev.hip);
      prev.thigh = g.thighCirc;
      prev.hip = g.hipCirc;
    }
  }
});

test('허벅지를 바꿔도 가슴·허리·배 두께는 그대로', () => {
  const a = setup('male', { thigh: 'thin' }).fit.measured;
  const b = setup('male', { thigh: 'thick' }).fit.measured;
  for (const k of ['chestCirc', 'waistCirc', 'chestDepth', 'bellyDepth', 'shoulderWidth']) assert.ok(Math.abs(a[k] - b[k]) < 0.6, `${k} ${a[k]} vs ${b[k]}`);
});

test('바지 쉘이 다리를 따라감: 몸에 붙는 사이즈면 허벅지가 두꺼울 때 바지도 굵고, 엉덩이 아래에 턱이 없음', () => {
  // 같은 사이즈라도 옷이 몸보다 넉넉하면 바지 모양은 옷 실측대로(같음) → 몸에 붙는 가장 작은 사이즈로 비교
  const g = bottomSizes('Jeans', 'male', 'slim')[0].measurements;
  const widths = {};
  for (const thigh of ['thin', 'thick']) {
    const { input, body, fit } = setup('male', { thigh });
    const r = buildBottomMesh(models.male, { body, height: input.height, shape: input, garment: g, fit: null });
    const P = r.mesh.positions;
    const maxX = (y0, y1) => {
      let m = 0;
      for (let i = 0; i < P.length; i += 3) if (P[i + 1] >= y0 && P[i + 1] <= y1) m = Math.max(m, Math.abs(P[i]));
      return m;
    };
    const c = fit.L.crotch;
    // 가랑이 위(골반 판 아래쪽)가 바로 아래 허벅지보다 0.4cm 넘게 튀어나오지 않음
    assert.ok(maxX(c, c + 4) <= maxX(c - 5, c - 1) + 0.4, `${thigh}: ${maxX(c, c + 4).toFixed(2)} vs ${maxX(c - 5, c - 1).toFixed(2)}`);
    widths[thigh] = maxX(c - 12, c - 8);
  }
  assert.ok(widths.thick > widths.thin + 0.3, `${widths.thick} vs ${widths.thin}`);
});

test('손 비율: 손 길이(손목 ~ 손끝)는 키의 약 10.8%(여자 약 10.4%), 키가 작거나 커도 같은 비율', () => {
  const ratios = { male: [], female: [] };
  for (const [gender, heights] of [['male', [160, 178, 195]], ['female', [150, 161, 180]]]) {
    for (const height of heights) {
      const { input, body, fit } = setup(gender, { height });
      const model = models[gender];
      const r = buildBodyMesh(model, { body, height: input.height, shape: input });
      const F = handFrame(model, fit.positions);
      const P = r.mesh.positions;
      let len = 0;
      for (let i = model.n; i < P.length / 3; i++) {
        if (P[i * 3] <= 0) continue;
        const d = Math.hypot(P[i * 3] - F.cw[0], P[i * 3 + 1] - F.cw[1], P[i * 3 + 2] - F.cw[2]);
        if (d < 30) len = Math.max(len, d);
      }
      ratios[gender].push(len / input.height);
    }
  }
  for (const r of ratios.male) assert.ok(r > 0.102 && r < 0.112, `남 ${r.toFixed(4)}`);
  for (const r of ratios.female) assert.ok(r > 0.098 && r < 0.108, `여 ${r.toFixed(4)}`);
  for (const g of ['male', 'female']) assert.ok(Math.max(...ratios[g]) - Math.min(...ratios[g]) < 0.003, `${g} 키별 비율 차이`);
  assert.ok(ratios.female[1] < ratios.male[1]);
});
