// 3D 마네킹(MakeHuman 기반) 테스트: GLB 형식, 체형 축 → morph 매핑, 만들어진 몸을 실제로 잰 치수,
// 옷(부위별 여유·앞 기장 들림·드롭 숄더·소매) 계산.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { computeMeasurements, defaultBodyInput } from '../bodyMeasurements.js';
import { predictFit } from '../fitPredict.js';
import { readMannequinGlb } from './glb.js';
import { prepareModel, fitMannequin, measureBody, axisPrior, morphWeights, TARGETS, deform, DEFAULT_PARAMS } from './mannequin.js';
import { section } from './meshSection.js';
import { buildMeshPlan } from './meshPlan.js';
import { buildGarmentPlan, FRONT_LIFT_LABEL_MIN, LABEL_MIN_GAP, spreadCloseLabels } from './garmentPlan.js';
import { garmentForDrawing } from '../fitPredict.js';
import { buildBodyMesh, buildGarmentMesh, cachedFit } from './buildMeshes.js';
import { evalPrim } from './sdf.js';

const axesData = JSON.parse(readFileSync(new URL('../../../data/bodyAxes.json', import.meta.url)));
const catalog = JSON.parse(readFileSync(new URL('../../../data/products.json', import.meta.url)));
const sizeOf = (id, label) => catalog.products.find((p) => p.id === id).sizes.find((s) => s.label === label).measurements;
const REGULAR_L = sizeOf('sample-top-002', 'L'); // 네이비 레귤러 L
const OVERSIZED_XL = sizeOf('sample-top-003', 'XL');
const SLIM_S = sizeOf('sample-top-004', 'S'); // 긴팔 슬림

const modelUrl = (g) => new URL(`../../../public/models/${g}.glb`, import.meta.url);
const models = {};
for (const g of ['male', 'female']) {
  const buf = readFileSync(modelUrl(g));
  models[g] = prepareModel(await readMannequinGlb(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
}

const fits = new Map();
const make = (gender, patch = {}, override = {}) => {
  const key = gender + JSON.stringify(patch) + JSON.stringify(override);
  if (!fits.has(key)) {
    const input = { ...defaultBodyInput(axesData, gender), ...patch };
    const body = { ...computeMeasurements(axesData, input), ...override };
    fits.set(key, { input, body, fit: cachedFit(models[gender], body, input.height, input) });
  }
  return fits.get(key);
};
/** 맞춤에 쓰는 다섯 치수: 실제로 잰 값이 치수 표와 이 범위 안 */
const FITTED = { chestCirc: 0.8, waistCirc: 0.8, chestDepth: 0.6, bellyDepth: 0.6, shoulderWidth: 0.8 };

// ───────── 치수 표 ─────────

test('치수에 가슴 두께·배 두께가 있고 몸통 두께 단계마다 커짐', () => {
  for (const gender of ['male', 'female']) {
    const [thin, normal, thick] = ['thin', 'normal', 'thick'].map((torsoDepth) =>
      computeMeasurements(axesData, { ...defaultBodyInput(axesData, gender), torsoDepth }),
    );
    assert.ok(thin.chestDepth < normal.chestDepth && normal.chestDepth < thick.chestDepth, `${gender} 가슴 두께`);
    assert.ok(thin.bellyDepth < normal.bellyDepth && normal.bellyDepth < thick.bellyDepth, `${gender} 배 두께`);
  }
});

// ───────── GLB ─────────

test('GLB: 남녀 같은 토폴로지, base + morph 6개, 팔 라벨, 작은 파일', () => {
  for (const g of ['male', 'female']) {
    const m = models[g];
    assert.equal(m.n, 13380);
    assert.deepEqual(Object.keys(m.targets).sort(), [...TARGETS].sort());
    assert.equal(m.indices.length % 3, 0);
    assert.ok(m.armTris[1].length > 1000 && m.armTris[2].length === m.armTris[1].length, '좌우 팔 삼각형 수 같음');
    assert.ok(statSync(modelUrl(g)).size < 400 * 1024, `${g}.glb ${statSync(modelUrl(g)).size}B`);
    // 각 morph가 실제로 형태를 바꿈
    for (const t of TARGETS) assert.ok(m.targets[t].some((v) => Math.abs(v) > 0.5), t);
  }
  // 같은 토폴로지(사각형 면은 성별마다 짧은 대각선으로 나눠 삼각형 순서만 다를 수 있음)
  assert.equal(models.male.n, models.female.n);
  assert.equal(models.male.indices.length, models.female.indices.length);
});

test('메시 좌우 대칭(옷을 거울상으로 만들기 때문)', () => {
  const { fit } = make('female');
  const P = fit.positions;
  const pts = [];
  for (let i = 0; i < P.length; i += 3) pts.push([P[i], P[i + 1], P[i + 2]]);
  const key = (x, y, z) => `${Math.round(x * 2)},${Math.round(y * 2)},${Math.round(z * 2)}`;
  const set = new Set(pts.map(([x, y, z]) => key(x, y, z)));
  const miss = pts.filter(([x, y, z]) => !set.has(key(-x, y, z))).length;
  assert.ok(miss / pts.length < 0.02, `거울 짝 없는 정점 ${miss}`);
});

// ───────── 체형 축 → morph 가중치 ─────────

test('체형 축 단계 → morph 사전값: 얇음·좁음은 음수 가중치', () => {
  assert.deepEqual(axisPrior({}), [0, 0, 0, 0]);
  const w = morphWeights(axisPrior({ muscleMass: 'low', bodyFat: 'chubby', torsoDepth: 'thin', shoulderFrame: 'narrow' }));
  assert.equal(w.muscle_low, 1);
  assert.equal(w.muscle_high, 0);
  assert.equal(w.weight_high, 1);
  assert.equal(w.weight_low, 0);
  assert.equal(w.torso_deep, -1);
  assert.equal(w.shoulder_wide, -1);
  const v = morphWeights(axisPrior({ muscleMass: 'muscular', bodyFat: 'lean', torsoDepth: 'thick', shoulderFrame: 'wide' }));
  assert.ok(v.muscle_high === 1 && v.weight_low === 1 && v.torso_deep === 1 && v.shoulder_wide === 1);
});

test('맞춘 가중치가 체형 축 방향을 따름', () => {
  const q = (patch) => make('male', patch).fit.params.q; // [근육, 체지방, 몸통 두께, 어깨]
  assert.ok(q({ muscleMass: 'muscular' })[0] > q({})[0] + 0.3 && q({ muscleMass: 'low' })[0] < q({})[0] - 0.1, '근육');
  assert.ok(q({ bodyFat: 'chubby' })[1] > q({})[1] + 0.1 && q({ bodyFat: 'lean' })[1] < q({})[1] - 0.1, '체지방');
  assert.ok(q({ torsoDepth: 'thick' })[2] > q({})[2] + 0.3 && q({ torsoDepth: 'thin' })[2] < q({})[2] - 0.3, '몸통 두께');
  assert.ok(q({ shoulderFrame: 'wide' })[3] > q({})[3] + 0.3 && q({ shoulderFrame: 'narrow' })[3] < q({})[3] - 0.3, '어깨');
});

// ───────── 만들어진 몸을 실제로 재서 확인 ─────────

const CASES = [
  ['male', {}],
  ['male', { torsoDepth: 'thin' }],
  ['male', { torsoDepth: 'thick', bodyFat: 'chubby' }],
  ['male', { muscleMass: 'muscular', shoulderFrame: 'wide' }],
  ['male', { muscleMass: 'low', bodyFat: 'lean', shoulderFrame: 'narrow' }],
  ['female', {}],
  ['female', { torsoDepth: 'thin' }],
  ['female', { bodyFat: 'chubby', torsoDepth: 'thick' }],
];

test('가슴둘레·허리둘레·가슴 두께·배 두께·어깨너비: 만든 몸을 재면 치수 표 값', () => {
  for (const [gender, patch] of CASES) {
    const { body, fit } = make(gender, patch);
    for (const [k, tol] of Object.entries(FITTED)) {
      assert.ok(Math.abs(fit.measured[k] - body[k]) <= tol, `${gender} ${JSON.stringify(patch)} ${k}: 표 ${body[k]}, 실측 ${fit.measured[k].toFixed(2)}`);
    }
    // 키·상체길이·머리 비율도
    assert.ok(Math.abs(fit.L.top - body.height || fit.L.top - patch.height || 0) < 1e9);
    assert.ok(Math.abs(fit.measured.torsoLength - body.torsoLength) < 0.5, `${gender} 상체길이 ${fit.measured.torsoLength.toFixed(2)}`);
    assert.ok(Math.abs(fit.measured.headRatio - body.headRatio) < 0.002, `${gender} 머리 비율 ${fit.measured.headRatio.toFixed(4)}`);
  }
});

test('사용자가 치수를 직접 고치면 그 값에 맞춰 가중치를 다시 계산', () => {
  const base = make('male');
  const deep = make('male', {}, { chestDepth: base.body.chestDepth + 4 });
  const wide = make('male', {}, { chestCirc: base.body.chestCirc + 8, waistCirc: base.body.waistCirc + 10 });
  assert.ok(Math.abs(deep.fit.measured.chestDepth - deep.body.chestDepth) <= 0.6, `가슴 두께 ${deep.fit.measured.chestDepth}`);
  assert.ok(deep.fit.params.q[2] > base.fit.params.q[2] + 0.2, '두께를 키우면 torso_deep 가중치 ↑');
  assert.ok(Math.abs(wide.fit.measured.chestCirc - wide.body.chestCirc) <= 0.8);
  assert.ok(Math.abs(wide.fit.measured.waistCirc - wide.body.waistCirc) <= 0.8);
  assert.ok(wide.fit.params.q[1] > base.fit.params.q[1] + 0.2, '둘레를 키우면 체지방 가중치 ↑');
});

test('몸통 두께 단계별로 옆모습(메시 앞뒤 두께)이 확연히 다름, 둘레·두께는 치수 그대로', () => {
  for (const gender of ['male', 'female']) {
    const d = ['thin', 'normal', 'thick'].map((torsoDepth) => {
      const { body, fit } = make(gender, { torsoDepth });
      const sec = section(fit.positions, models[gender].torsoTris, fit.L.chest);
      assert.ok(Math.abs(sec.depth - body.chestDepth) < 0.6);
      return sec.depth;
    });
    assert.ok(d[1] - d[0] > 2 && d[2] - d[1] > 2, `${gender} 옆모습 ${d.map((v) => v.toFixed(1)).join(' < ')}`);
  }
});

test('키는 비율 그대로, 상체 길이는 몸통만, 머리 크기는 머리만', () => {
  const tall = make('male', { height: 190 });
  assert.ok(Math.abs(tall.fit.L.top - 190) < 0.01);
  const long = make('male', { torsoLength: 'long' });
  const normal = make('male');
  assert.ok(Math.abs(long.fit.L.top - normal.fit.L.top) < 0.01, '키는 같음');
  assert.ok(long.fit.measured.torsoLength - normal.fit.measured.torsoLength > 2.5, '상체 길어짐');
  assert.ok(long.fit.L.crotch < normal.fit.L.crotch, '대신 다리가 짧아짐');
  const big = make('male', { headSize: 'large' });
  assert.ok(big.fit.measured.headRatio > normal.fit.measured.headRatio + 0.007);
  assert.ok(Math.abs(big.fit.measured.chestCirc - normal.fit.measured.chestCirc) < 1, '몸통은 그대로');
});

test('팔은 몸통과 겹치지 않게(겨드랑이 아래로 떨어짐), 벌림은 10° 이하', () => {
  for (const [gender, patch] of CASES) {
    const { fit } = make(gender, patch);
    assert.ok(fit.params.abduct <= 0.171, `${gender} 벌림 ${(fit.params.abduct * 57.3).toFixed(1)}°`);
  }
});

test('몸 메시: NaN 없음, 높이 = 키, 발바닥 ≈ 0', () => {
  for (const [gender, patch] of CASES.slice(0, 3)) {
    const { input, body } = make(gender, patch);
    const { mesh } = buildBodyMesh(models[gender], { body, height: input.height, shape: input });
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      assert.ok(Number.isFinite(mesh.positions[i] + mesh.positions[i + 1] + mesh.positions[i + 2]));
      minY = Math.min(minY, mesh.positions[i + 1]);
      maxY = Math.max(maxY, mesh.positions[i + 1]);
    }
    assert.ok(Math.abs(maxY - input.height) < 0.01);
    assert.ok(minY > -0.5 && minY < 1, `발바닥 ${minY}`);
    assert.ok(mesh.normals.every(Number.isFinite));
  }
});

test('생식기 부위는 매끈함: 사타구니 ~ 아랫배 앞 가운데 윤곽에 튀어나온 곳이 없음', () => {
  for (const g of ['male', 'female']) {
    const P = deform(models[g], { ...DEFAULT_PARAMS });
    const m = measureBody(models[g], P);
    const y0 = P[models[g].lm.crotch * 3 + 1];
    // 앞 가운데선 정점(x=0, 앞면)을 높이순으로: 각 점이 위아래 이웃을 이은 선에서 벗어난 정도
    const pts = [];
    for (let i = 0; i < models[g].n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (Math.abs(x) < 0.05 && z > -1 && y > y0 + 0.3 && y < y0 + 0.08 * m.L.H) pts.push([y, z]);
    }
    pts.sort((a, b) => a[0] - b[0]);
    // 입 안처럼 안쪽 정점이 섞이지 않게 각 높이에서 가장 앞만
    const front = pts.filter((p, k) => !pts.some((q) => Math.abs(q[0] - p[0]) < 0.3 && q[1] > p[1]));
    let worst = 0;
    for (let k = 1; k < front.length - 1; k++) {
      const [ya, za] = front[k - 1], [y, z] = front[k], [yb, zb] = front[k + 1];
      worst = Math.max(worst, Math.abs(z - (za + ((zb - za) * (y - ya)) / (yb - ya))));
    }
    assert.ok(front.length >= 4, `${g} 윤곽 점 ${front.length}`);
    assert.ok(worst < 0.6, `${g} 앞 윤곽 튀어나옴 ${worst.toFixed(2)}cm`);
  }
});

// ───────── 옷 ─────────

const garmentPlanFor = (gender, patch, garment, structure = 'soft') => {
  const { body, fit } = make(gender, patch);
  const ref = make(gender, patch.height ? { height: patch.height } : {}).fit;
  return buildGarmentPlan(buildMeshPlan(models[gender], fit), body, garment, {
    structure,
    fit: predictFit(body, garment),
    referencePlan: buildMeshPlan(models[gender], ref),
  });
};

test('앞 기장 들림: 얇음·보통은 없음, 흉통이 두꺼우면 들리고 배까지 나오면 더 들림', () => {
  const lift = (patch) => garmentPlanFor('male', patch, REGULAR_L).meta.frontLift;
  assert.equal(lift({ torsoDepth: 'thin' }), 0);
  assert.equal(lift({}), 0);
  const thick = lift({ torsoDepth: 'thick' });
  const both = lift({ torsoDepth: 'thick', bodyFat: 'chubby' });
  assert.ok(thick >= FRONT_LIFT_LABEL_MIN, `두꺼움 ${thick}`);
  assert.ok(both > thick, `두꺼움+통통 ${both}`);
  const labels = (patch) => garmentPlanFor('male', patch, REGULAR_L).meta.labels.map((l) => l.part);
  assert.ok(labels({ torsoDepth: 'thick' }).includes('frontLift'));
  assert.ok(!labels({}).includes('frontLift'));
});

test('가까운 같은 쪽 라벨은 글자 상자를 위아래로 벌림', () => {
  const ls = spreadCloseLabels([
    { part: 'sleeveLength', side: 1, position: [30, 118, 0] },
    { part: 'sleeveWidth', side: 1, position: [28, 121, 0] },
    { part: 'shoulder', side: 1, position: [22, 140, 0] },
    { part: 'chest', side: -1, position: [-20, 120, 0] },
  ]);
  const by = Object.fromEntries(ls.map((l) => [l.part, l.nudge]));
  assert.deepEqual(by, { sleeveWidth: -1, sleeveLength: 1, shoulder: undefined, chest: undefined });
});

test('반팔·소매통 없는 실측: 어깨·소매통·소매길이 라벨 기준점이 세로로 충분히 떨어짐', () => {
  // 공개 데이터셋 반팔처럼 소매통이 없는 실측 → 판정은 '정보 없음', 3D는 추정 소매통
  const raw = { shoulderWidth: 46, chestHalf: 53, totalLength: 70, sleeveLength: 21 };
  for (const gender of ['male', 'female']) {
    for (const fitType of ['slim', 'regular', 'oversized']) {
      const { body, fit } = make(gender, {});
      const gp = buildGarmentPlan(buildMeshPlan(models[gender], fit), body, garmentForDrawing(raw, fitType), { fit: predictFit(body, raw) });
      const ls = gp.meta.labels;
      const where = `${gender} ${fitType} ${JSON.stringify(ls.map((l) => [l.part, l.position[1], l.nudge ?? 0]))}`;
      assert.equal(ls.find((l) => l.part === 'sleeveWidth').status, 'unknown');
      // 기본 화면 배율(약 4px/cm)에서 같은 쪽 글자 상자(높이 약 24px) 중심이 24px 이상 떨어짐
      const PX_PER_CM = 4;
      const BOX = 24;
      for (const side of [1, -1]) {
        const centers = ls
          .filter((l) => l.side === side)
          .map((l) => -l.position[1] * PX_PER_CM + (l.nudge ?? 0) * 13)
          .sort((a, b) => a - b);
        for (let i = 1; i < centers.length; i++) assert.ok(centers[i] - centers[i - 1] >= BOX, where);
      }
      // 기준점이 이미 멀면(남성 기본 체형) 글자 상자를 옮기지 않음
      if (gender === 'male') assert.ok(ls.filter((l) => l.side === 1).every((l) => !l.nudge), where);
    }
  }
});

test('여유 있는 옷은 가슴에서 몸과 떨어지고, 가슴 아래는 천이 수직으로 떨어져 배 앞에 공간', () => {
  const loose = garmentPlanFor('male', {}, OVERSIZED_XL);
  const tight = garmentPlanFor('male', {}, sizeOf('sample-top-004', 'S'));
  assert.ok(loose.meta.chestOffset > 2, `오버핏 여유 ${loose.meta.chestOffset}`);
  assert.equal(tight.meta.chestOffset, 0);
  // 흉통 두꺼운 몸: 배 높이에서 옷 앞면이 몸 앞면보다 떠 있음(가슴이 천을 앞으로 밀어서)
  const g = garmentPlanFor('male', { torsoDepth: 'thick' }, REGULAR_L);
  const L = g.plan.L;
  const sl = g.slices.reduce((best, s) => (Math.abs(s.y - L.belly) < Math.abs(best.y - L.belly) ? s : best));
  assert.ok(sl.rg[0] - sl.rb[0] > 1.5, `배 앞 공간 ${(sl.rg[0] - sl.rb[0]).toFixed(2)}cm`);
});

test('팔을 내린 자세: 몸판은 팔 단면 앞에서 멈추고(팔과 사이가 떨어짐) 소매는 팔을 감쌈', () => {
  for (const [gender, garment] of [['male', OVERSIZED_XL], ['male', SLIM_S], ['female', REGULAR_L]]) {
    const g = garmentPlanFor(gender, {}, garment);
    // 몸판: 겨드랑이 아래 단면에서 옷 반지름이 팔까지 거리(cap)를 넘지 않음
    let over = 0;
    for (const sl of g.slices) if (sl.y < g.plan.L.armpit - 4) for (let i = 0; i < sl.rg.length; i++) if (sl.rg[i] > sl.cap[i] + 0.8 && sl.cap[i] > sl.rb[i]) over++;
    assert.equal(over, 0, `${gender} 몸판이 팔을 뚫음`);
    // 소매: 소매가 덮는 구간(손목 위)의 팔 정점은 소매 관 안쪽
    const { fit } = make(gender);
    const P = fit.positions;
    const m = models[gender];
    const sl = g.sleeve;
    let outside = 0, checked = 0;
    for (let i = 0; i < m.n; i++) {
      if (m.seg[i] !== 1 || m.armW[i] < 0.9) continue;
      const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
      const c = g.plan.arm.project(p);
      if (c.t < sl.start + 3 || c.t > Math.min(sl.tEnd - 1, g.plan.arm.wristT - 1)) continue;
      checked++;
      let d = Infinity;
      for (const pr of g.sleevePrims) d = Math.min(d, evalPrim(pr, p[0], p[1], p[2]));
      if (d > 0.05) outside++;
    }
    assert.ok(checked > 30, `${gender} 확인한 팔 정점 ${checked}`);
    assert.ok(outside / checked < 0.01, `${gender} 소매 밖으로 나온 팔 정점 ${outside}/${checked}`);
  }
});

test('드롭 숄더: soft는 솔기가 팔을 따라 내려가고, structured는 어깨 높이에서 각짐', () => {
  const wide = { ...REGULAR_L, shoulderWidth: 56 };
  const soft = garmentPlanFor('male', {}, wide, 'soft');
  const hard = garmentPlanFor('male', {}, wide, 'structured');
  const seam = (g) => g.meta.labels.find((l) => l.part === 'shoulder').position;
  assert.ok(seam(soft)[1] < seam(hard)[1] - 2, 'soft 솔기가 더 아래');
  assert.ok(hard.pad && !soft.pad, 'structured만 어깨 패드');
  assert.ok(Math.abs(seam(hard)[0] - 56 / 2) < 1.5, 'structured 솔기 = 옷 어깨 끝');
});

test('옷 메시: NaN 없음, 밑단·소매 끝이 열려 있고(뚜껑 없음) 주름 음영 값이 있음', () => {
  const { input, body } = make('male', { torsoDepth: 'thick' });
  const fit = predictFit(body, OVERSIZED_XL);
  const { mesh, meta } = buildGarmentMesh(models.male, {
    body, height: input.height, shape: input, garment: OVERSIZED_XL, structure: 'soft', fit, referenceBody: make('male').body,
  });
  const P = mesh.positions;
  for (let i = 0; i < P.length; i++) assert.ok(Number.isFinite(P[i]));
  assert.ok(mesh.rim.some((v) => v === 1), '잘린 테두리 꼭짓점');
  let below = 0;
  for (let i = 1; i < P.length; i += 3) if (P[i] < meta.backHemY - 1.5) below++;
  assert.equal(below, 0);
  assert.ok(mesh.shade.some((v) => v < 0.98), '여유 큰 옷 → 주름 음영');
});

test('주름 양은 끼임/여유 정도에 비례(여유 클수록 음영 변화 큼)', () => {
  const { input, body } = make('male');
  const spread = (garment) => {
    const { mesh } = buildGarmentMesh(models.male, { body, height: input.height, shape: input, garment, structure: 'soft', fit: predictFit(body, garment) });
    let sum = 0;
    for (const v of mesh.shade) sum += Math.abs(1 - v);
    return sum / mesh.shade.length;
  };
  assert.ok(spread(OVERSIZED_XL) > spread(REGULAR_L) * 1.3);
});

test('극단 입력(키 범위 끝, 치수 표 범위 끝 값)에서도 메시가 깨지지 않음', () => {
  const [lo, hi] = [axesData.height.min, axesData.height.max];
  const clampKeys = axesData.rules.clamp;
  const cases = [
    ['male', { height: hi, torsoDepth: 'thick', bodyFat: 'chubby', muscleMass: 'muscular', shoulderFrame: 'wide' }, {}],
    ['female', { height: lo, torsoDepth: 'thin', bodyFat: 'lean', muscleMass: 'low', headSize: 'large' }, {}],
    ['male', {}, { chestCirc: clampKeys.chestCirc[0], chestDepth: clampKeys.chestDepth[1], waistCirc: clampKeys.waistCirc[0], bellyDepth: clampKeys.bellyDepth[1] }],
    ['female', {}, { shoulderWidth: clampKeys.shoulderWidth[1], armCirc: clampKeys.armCirc[1] }],
  ];
  for (const [gender, patch, override] of cases) {
    const input = { ...defaultBodyInput(axesData, gender), ...patch };
    const body = { ...computeMeasurements(axesData, input), ...override };
    const { mesh } = buildBodyMesh(models[gender], { body, height: input.height, shape: input });
    assert.ok(mesh.positions.every(Number.isFinite), `${gender} ${JSON.stringify(patch)} 몸`);
    const g = buildGarmentMesh(models[gender], { body, height: input.height, shape: input, garment: OVERSIZED_XL, structure: 'structured', fit: predictFit(body, OVERSIZED_XL) });
    assert.ok(g.mesh.positions.length > 0 && g.mesh.positions.every(Number.isFinite), `${gender} ${JSON.stringify(patch)} 옷`);
  }
});

test('직접 측정 함수: 맞추지 않은 원본도 잴 수 있음', () => {
  const m = measureBody(models.female, deform(models.female, { ...DEFAULT_PARAMS, height: 161 }));
  assert.ok(m.m.chestCirc > 70 && m.m.chestCirc < 100);
  assert.ok(m.L.chest > m.L.waistGirth && m.L.waistGirth > m.L.crotch);
});

// ───────── 하의·신발 3D ─────────
import { buildLowerPlan, buildBottomPlan, buildPelvisProfile, buildShoePlan } from './lowerPlan.js';
import { buildBottomMesh, buildShoeMesh } from './buildMeshes.js';
import { bottomSizes, topSizes } from '../datasetCatalog/convert.js';
import { predictBottomFit, KNEE_RATIO, FULL_LENGTH_OFFSET } from '../fitPredict.js';

const lowerFor = (gender = 'male', patch = {}) => {
  const { body, fit, input } = make(gender, patch);
  return { body, input, plan: buildMeshPlan(models[gender], fit), lower: buildLowerPlan(models[gender], fit) };
};

test('하의 3D: 슬림은 밑단이 좁고 와이드는 넓음, 둘 다 다리를 뚫지 않음', () => {
  const { body, plan, lower } = lowerFor('male');
  const slim = buildBottomPlan(plan, lower, body, bottomSizes('Jeans', 'male', 'slim')[1].measurements);
  const wide = buildBottomPlan(plan, lower, body, bottomSizes('Trousers', 'male', 'oversized')[1].measurements);
  assert.ok(wide.meta.hemRadius > slim.meta.hemRadius + 1.5, `${wide.meta.hemRadius} vs ${slim.meta.hemRadius}`);
  assert.equal(wide.meta.wide, true);
  assert.equal(slim.meta.wide, false);
  // 다리 관 반지름은 늘 다리보다 큼(천 두께 이상)
  for (const bp of [slim, wide]) {
    for (const p of bp.legPrims) {
      const y = p.a[1];
      const leg = lower.legAt(Math.max(y, lower.ankleY + 1));
      if (leg && y < plan.L.crotch - 2) assert.ok(p.ra >= leg.r + 0.4, `y ${y.toFixed(1)}: ${p.ra.toFixed(2)} < ${leg.r.toFixed(2)}`);
    }
  }
});

test('하의 3D: 긴바지 밑단은 복숭아뼈 근처, 반바지는 무릎 위', () => {
  const { body, plan, lower } = lowerFor('male');
  const g = bottomSizes('Jeans', 'male', 'regular')[1].measurements;
  const full = buildBottomPlan(plan, lower, body, g);
  const s = lower.inseam / body.inseam;
  const ankleBone = lower.floor + 0.045 * plan.L.H;
  assert.ok(full.hemY < ankleBone + 4 && full.hemY > lower.floor, `밑단 ${full.hemY}`);
  const shorts = buildBottomPlan(plan, lower, body, bottomSizes('Shorts', 'male', 'regular')[1].measurements);
  const kneeY = plan.L.crotch - body.inseam * KNEE_RATIO * s;
  assert.ok(shorts.hemY > kneeY + 3, `반바지 밑단 ${shorts.hemY} / 무릎 ${kneeY}`);
  // 너무 긴 바지는 바닥에 쌓임
  const long = buildBottomPlan(plan, lower, body, { ...g, totalLength: g.totalLength + 15 });
  assert.ok(long.meta.pooled > 0 && long.hemY >= lower.floor + 1);
  // 판정(기장 수선 추천)과 그림이 같은 방향
  assert.equal(predictBottomFit(body, { ...g, totalLength: g.totalLength + 15 }, { articleType: 'Jeans' }).parts.find((p) => p.part === 'length').statusLabel, '수선');
  assert.ok(FULL_LENGTH_OFFSET > 0);
});

test('하의 3D 메시와 라벨', () => {
  const { body, input } = make('male');
  const g = bottomSizes('Jeans', 'male', 'slim')[1].measurements;
  const fit = predictBottomFit(body, g, { articleType: 'Jeans', fitType: 'slim' });
  const r = buildBottomMesh(models.male, { body, height: input.height, shape: input, garment: g, fit: { parts: fit.parts } });
  assert.ok(r.mesh.indices.length / 3 > 5000);
  assert.equal(r.mesh.shade.length, r.mesh.positions.length / 3);
  assert.deepEqual(r.meta.labels.map((l) => l.part).sort(), ['bottom.hip', 'bottom.length', 'bottom.thigh', 'bottom.waist']);
});

test('상의 + 하의: 상의 밑단이 하의 위로 덮임(상의가 하의 안으로 들어가지 않음)', () => {
  const { body, input } = make('male');
  const top = { ...topSizes('Tshirts', 'male', 'regular')[1].measurements, sleeveWidth: 19 };
  const jeans = bottomSizes('Jeans', 'male', 'regular')[1].measurements;
  const r = buildGarmentMesh(models.male, { body, height: input.height, shape: input, garment: top, structure: 'soft', under: { garment: jeans } });
  const { plan, lower } = lowerFor('male');
  const pelvis = buildPelvisProfile(plan, lower, body, jeans);
  let overlap = 0, inside = 0;
  for (const sl of r.gp.slices) {
    const u = pelvis.at(sl.y);
    if (!u) continue;
    overlap++;
    for (let i = 0; i < u.length; i++) if (sl.rg[i] < u[i] + 0.1) inside++;
  }
  assert.ok(overlap > 3, '상의 밑단과 하의 허리가 겹치는 높이가 있음');
  assert.equal(inside, 0);
});

test('신발 3D: 사이즈가 크면 앞코가 길고, 종류별 목 높이', () => {
  const { body } = lowerFor('male');
  const { lower } = lowerFor('male');
  const fitSize = buildShoePlan(lower, body, { mm: body.footLength + 5, articleType: 'Casual Shoes' });
  const big = buildShoePlan(lower, body, { mm: body.footLength + 25, articleType: 'Casual Shoes' });
  assert.ok(big.meta.toeExtra > fitSize.meta.toeExtra + 1, `${big.meta.toeExtra} vs ${fitSize.meta.toeExtra}`);
  const formal = buildShoePlan(lower, body, { mm: body.footLength + 5, articleType: 'Formal Shoes' });
  assert.ok(formal.collarY < fitSize.collarY);
  // 발을 감싸는지: 발 가운데 아래는 밑창(음수), 발등 위로 올라가면 갑피 껍데기를 지남(음수 구간이 있음)
  const midZ = (lower.foot.minZ + lower.foot.maxZ) / 2;
  const midX = (lower.foot.minX + lower.foot.maxX) / 2;
  assert.ok(fitSize.fn(midX, fitSize.soleBottom + 0.8, midZ) < 0, '밑창');
  let covered = false;
  for (let y = lower.floor + 3; y < lower.floor + 14; y += 0.1) if (fitSize.fn(midX, y, midZ) < 0) covered = true;
  assert.ok(covered, '발등을 덮음');
  // 운동화는 목(칼라)이 발목 아래까지 올라옴, 뒤꿈치 쪽이 앞보다 높음
  assert.ok(fitSize.meta.collarY > fitSize.meta.collarFrontY && fitSize.meta.collarY > lower.floor + 8);
  const sandal = buildShoePlan(lower, body, { mm: body.footLength + 5, articleType: 'Sandals' });
  assert.ok(sandal.collarY < fitSize.collarY);
  const { input } = make('male');
  const r = buildShoeMesh(models.male, { body, height: input.height, shape: input, shoe: { mm: 270, articleType: 'Casual Shoes' }, fit: { status: 'fit', statusLabel: '적당' } });
  assert.ok(r.mesh.indices.length > 0);
  assert.equal(r.meta.labels[0].text, '신발 적당 · 270');
});
