// 3D 마네킹: 치수 → 형태 매핑 테스트. 특히 몸통 두께 단계별로 실제 만들어진 몸의 앞뒤 두께가 달라지는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeMeasurements, defaultBodyInput } from '../bodyMeasurements.js';
import { predictFit } from '../fitPredict.js';
import {
  torsoSection,
  superEllipsePerimeter,
  buildBodyPlan,
  measureDepthAt,
  measureCircumferences,
  shapeLevels,
} from './bodyPlan.js';
import { buildGarmentPlan, FRONT_LIFT_LABEL_MIN } from './garmentPlan.js';
import { buildBodyMesh, buildGarmentMesh } from './buildMeshes.js';

const axesData = JSON.parse(readFileSync(new URL('../../../data/bodyAxes.json', import.meta.url)));
const catalog = JSON.parse(readFileSync(new URL('../../../data/products.json', import.meta.url)));
const sizeOf = (id, label) => catalog.products.find((p) => p.id === id).sizes.find((s) => s.label === label).measurements;
const REGULAR_L = sizeOf('sample-top-002', 'L'); // 네이비 레귤러 L
const OVERSIZED_XL = sizeOf('sample-top-003', 'XL');

const make = (gender, patch = {}) => {
  const input = { ...defaultBodyInput(axesData, gender), ...patch };
  const body = computeMeasurements(axesData, input);
  return { input, body, plan: buildBodyPlan(body, input.height, input) };
};
const plans = new Map();
const cached = (gender, patch = {}) => {
  const key = gender + JSON.stringify(patch);
  if (!plans.has(key)) plans.set(key, make(gender, patch));
  return plans.get(key);
};
const sideDepth = ({ plan }, at = 'chest') => measureDepthAt(plan, plan.L[at]);

// ───────── 치수 표 ─────────

test('치수에 가슴 두께·배 두께가 있고 몸통 두께 단계마다 커짐', () => {
  for (const gender of ['male', 'female']) {
    const [thin, normal, thick] = ['thin', 'normal', 'thick'].map((torsoDepth) => cached(gender, { torsoDepth }).body);
    assert.ok(thin.chestDepth < normal.chestDepth && normal.chestDepth < thick.chestDepth, `${gender} 가슴 두께`);
    assert.ok(thin.bellyDepth < normal.bellyDepth && normal.bellyDepth < thick.bellyDepth, `${gender} 배 두께`);
  }
});

test('체지방은 배 두께에, 근육량은 가슴 두께에 더 크게 반영', () => {
  const normal = cached('male').body;
  const chubby = cached('male', { bodyFat: 'chubby' }).body;
  const muscular = cached('male', { muscleMass: 'muscular' }).body;
  assert.ok(chubby.bellyDepth - normal.bellyDepth > chubby.chestDepth - normal.chestDepth);
  assert.ok(muscular.chestDepth > normal.chestDepth);
  assert.equal(muscular.bellyDepth, normal.bellyDepth);
});

// ───────── 단면 매핑 ─────────

test('같은 둘레에서 두께가 작으면 납작하고 넓은 타원, 크면 둥근 통', () => {
  const flat = torsoSection(96, 19);
  const round = torsoSection(96, 28);
  assert.ok(flat.a > round.a + 3, `반폭 ${flat.a.toFixed(1)} vs ${round.a.toFixed(1)}`);
  assert.ok(flat.a / (flat.depth / 2) > 1.7, '얇음: 가로가 두께의 1.7배 이상(납작)');
  assert.ok(round.a / (round.depth / 2) < 1.3, '두꺼움: 원에 가까움');
  // 단면 둘레는 치수 그대로
  for (const sec of [flat, round]) {
    const per = (superEllipsePerimeter(sec.a, sec.f, sec.n) + superEllipsePerimeter(sec.a, sec.b, sec.n)) / 2;
    assert.ok(Math.abs(per - 96) < 0.2, `둘레 ${per.toFixed(2)}`);
  }
});

test('두께가 둘레로 불가능한 값이면 납작~원 범위로 자름', () => {
  assert.ok(torsoSection(70, 40).depth <= 70 / Math.PI);
  assert.ok(torsoSection(100, 5).depth >= 100 * 0.16 - 1e-9);
});

test('흉곽이 두꺼워지면 등보다 가슴이 더 앞으로 나옴', () => {
  const normal = sideDepth(cached('male'));
  const thick = sideDepth(cached('male', { torsoDepth: 'thick' }));
  const frontGain = thick.front - normal.front;
  const backGain = normal.back - thick.back;
  assert.ok(frontGain > backGain * 1.5, `앞 +${frontGain.toFixed(1)} / 뒤 +${backGain.toFixed(1)}`);
});

// ───────── 실제로 만들어진 몸(SDF)을 재서 확인 ─────────

test('몸통 두께 단계별로 만들어진 몸의 앞뒤 두께가 치수와 같고 단계마다 확연히 다름', () => {
  for (const gender of ['male', 'female']) {
    const depths = ['thin', 'normal', 'thick'].map((torsoDepth) => {
      const c = cached(gender, { torsoDepth });
      const chest = sideDepth(c, 'chest').depth;
      const belly = sideDepth(c, 'belly').depth;
      assert.ok(Math.abs(chest - c.body.chestDepth) < 0.6, `${gender} ${torsoDepth} 가슴: 목표 ${c.body.chestDepth}, 실제 ${chest.toFixed(2)}`);
      assert.ok(Math.abs(belly - c.body.bellyDepth) < 0.6, `${gender} ${torsoDepth} 배: 목표 ${c.body.bellyDepth}, 실제 ${belly.toFixed(2)}`);
      return chest;
    });
    assert.ok(depths[1] - depths[0] > 2.5 && depths[2] - depths[1] > 2.5, `${gender} 옆모습 두께 ${depths.map((d) => d.toFixed(1)).join(' < ')}`);
  }
});

test('만들어진 몸의 가슴·허리 둘레도 치수와 같음(줄자 측정)', () => {
  for (const [gender, patch] of [['male', {}], ['male', { torsoDepth: 'thick', bodyFat: 'chubby' }], ['female', {}], ['female', { torsoDepth: 'thin' }]]) {
    const { body, plan } = cached(gender, patch);
    const m = measureCircumferences(plan);
    assert.ok(Math.abs(m.chest - body.chestCirc) < 1.2, `${gender} ${JSON.stringify(patch)} 가슴둘레 ${m.chest.toFixed(1)} vs ${body.chestCirc}`);
    assert.ok(Math.abs(m.belly - body.waistCirc) < 1.2, `${gender} ${JSON.stringify(patch)} 허리둘레 ${m.belly.toFixed(1)} vs ${body.waistCirc}`);
  }
});

test('같은 가슴둘레라도 가슴 두께를 직접 바꾸면 옆모습 두께가 그만큼 달라짐', () => {
  const { input, body } = cached('male');
  const flat = buildBodyPlan({ ...body, chestDepth: 20 }, input.height, input);
  const deep = buildBodyPlan({ ...body, chestDepth: 28 }, input.height, input);
  const dFlat = measureDepthAt(flat, flat.L.chest).depth;
  const dDeep = measureDepthAt(deep, deep.L.chest).depth;
  assert.ok(dDeep - dFlat > 7, `옆모습 ${dFlat.toFixed(1)} → ${dDeep.toFixed(1)}`);
  // 둘레는 그대로 → 얇으면 옆으로 넓음
  assert.ok(Math.abs(measureCircumferences(flat).chest - measureCircumferences(deep).chest) < 1.5);
  assert.ok(flat.sections.chest.a > deep.sections.chest.a + 2);
});

test('배 두께를 직접 바꾸면 배 높이 앞쪽이 나오고 가슴은 그대로', () => {
  const { input, body, plan } = cached('male');
  // 허리둘레 82cm에서 가능한 최대 두께(원 ≈ 25.6cm) 안쪽 값
  const big = buildBodyPlan({ ...body, bellyDepth: body.bellyDepth + 3 }, input.height, input);
  const b0 = measureDepthAt(plan, plan.L.belly), b1 = measureDepthAt(big, big.L.belly);
  assert.ok(b1.front - b0.front > 2.4, `배 앞이 나옴 ${(b1.front - b0.front).toFixed(2)}`);
  assert.ok(Math.abs(b1.back - b0.back) < 1, '허리 뒤는 거의 그대로');
  assert.ok(Math.abs(measureDepthAt(big, big.L.chest).depth - measureDepthAt(plan, plan.L.chest).depth) < 0.6);
});

test('근육량↑ → 윤곽 선명(섞임 폭↓)·삼각근/이두 커짐, 체지방↑ → 윤곽 흐림(섞임 폭↑)·옆구리 살', () => {
  const normal = cached('male').plan;
  const muscular = cached('male', { muscleMass: 'muscular' }).plan;
  const chubby = cached('male', { bodyFat: 'chubby' }).plan;
  assert.ok(muscular.defK < normal.defK && chubby.defK > normal.defK);
  assert.ok(muscular.pop > normal.pop && chubby.pop < normal.pop);
  // 굵기(가로 반지름)
  const girth = (plan, tag) => plan.prims.find((p) => p.tag === tag).r[0];
  assert.ok(girth(muscular, 'deltoid') > girth(normal, 'deltoid') * 1.15);
  assert.ok(girth(muscular, 'bicep') > girth(normal, 'bicep') * 1.15);
  assert.ok(chubby.prims.some((p) => p.tag === 'loveHandle') && !normal.prims.some((p) => p.tag === 'loveHandle'));
});

test('여성은 가슴·넓은 골반, 남성은 대흉근·복근', () => {
  const f = cached('female').plan, m = cached('male').plan;
  assert.ok(f.prims.some((p) => p.tag === 'bust') && !f.prims.some((p) => p.tag === 'pec'));
  assert.ok(m.prims.filter((p) => p.tag === 'abs').length === 3); // 3줄 × 좌우 거울 = 6팩
  assert.ok(!f.prims.some((p) => p.tag === 'abs'), '여성(보통 근육)은 매끈한 배');
  assert.ok(f.sections.hip.a / f.sections.belly.a > m.sections.hip.a / m.sections.belly.a);
  assert.equal(shapeLevels({ gender: 'female' }).female, true);
});

test('척추 S라인: 옆에서 보면 견갑(등 위)이 허리보다 뒤로, 엉덩이가 다시 뒤로', () => {
  const { plan } = cached('male');
  const L = plan.L;
  const back = (y) => measureDepthAt(plan, y).back;
  assert.ok(back(L.chest + 4) < back(L.waist) - 1, '등 위가 허리보다 뒤');
  assert.ok(back(L.hip - 1) < back(L.waist) - 1, '엉덩이가 허리보다 뒤');
});

// ───────── 메시 ─────────

test('몸 메시: NaN 없음, 높이 = 키, 옆모습(메시 꼭짓점) 두께도 단계별로 다름', () => {
  const depthFromMesh = (gender, torsoDepth) => {
    const { input, body, plan } = cached(gender, { torsoDepth });
    const { mesh } = buildBodyMesh({ body, height: input.height, shape: input });
    const P = mesh.positions;
    let minY = Infinity, maxY = -Infinity, front = -Infinity, back = Infinity;
    for (let i = 0; i < P.length; i += 3) {
      assert.ok(Number.isFinite(P[i] + P[i + 1] + P[i + 2]));
      minY = Math.min(minY, P[i + 1]); maxY = Math.max(maxY, P[i + 1]);
      // 가슴 높이 띠, 팔 제외(가운데 쪽)
      if (Math.abs(P[i + 1] - plan.L.chest) < 0.6 && Math.abs(P[i]) < plan.sections.chest.a * 0.8) {
        front = Math.max(front, P[i + 2]); back = Math.min(back, P[i + 2]);
      }
    }
    assert.ok(Math.abs(maxY - input.height) < 1.5, `머리 끝 ${maxY.toFixed(1)}`);
    assert.ok(minY > -0.5 && minY < 1, `발바닥 ${minY.toFixed(2)}`);
    assert.ok(mesh.indices.length / 3 > 30000, '충분히 촘촘함');
    return front - back;
  };
  const thin = depthFromMesh('male', 'thin');
  const thick = depthFromMesh('male', 'thick');
  assert.ok(thick - thin > 5, `메시 옆모습 두께 ${thin.toFixed(1)} → ${thick.toFixed(1)}`);
});

// ───────── 옷 ─────────

const garmentPlanFor = (gender, patch, garment, structure = 'soft') => {
  const { body, plan } = cached(gender, patch);
  const ref = cached(gender).plan;
  return buildGarmentPlan(plan, body, garment, { structure, fit: predictFit(body, garment), referencePlan: ref });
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

test('여유 있는 옷은 가슴에서 몸과 떨어지고, 가슴 아래는 천이 수직으로 떨어져 배 앞에 공간', () => {
  const loose = garmentPlanFor('male', {}, OVERSIZED_XL);
  const tight = garmentPlanFor('male', {}, sizeOf('sample-top-004', 'S'));
  assert.ok(loose.meta.chestOffset > 2, `오버핏 여유 ${loose.meta.chestOffset}`);
  assert.equal(tight.meta.chestOffset, 0);
  // 흉통 두꺼운 몸: 배 높이에서 옷 앞면이 몸 앞면보다 떠 있음(가슴이 천을 앞으로 밀어서)
  const g = garmentPlanFor('male', { torsoDepth: 'thick' }, REGULAR_L);
  const L = g.plan.L;
  const sl = g.slices.reduce((best, s) => (Math.abs(s.y - L.belly) < Math.abs(best.y - L.belly) ? s : best));
  assert.ok(sl.rg[0] - sl.rb[0] > 1.0, `배 앞 공간 ${(sl.rg[0] - sl.rb[0]).toFixed(2)}cm`);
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
  const { input, body } = cached('male', { torsoDepth: 'thick' });
  const fit = predictFit(body, OVERSIZED_XL);
  const { mesh, meta } = buildGarmentMesh({
    body, height: input.height, shape: input, garment: OVERSIZED_XL, structure: 'soft', fit, referenceBody: cached('male').body,
  });
  const P = mesh.positions;
  for (let i = 0; i < P.length; i++) assert.ok(Number.isFinite(P[i]));
  assert.ok(mesh.rim.some((v) => v === 1), '잘린 테두리 꼭짓점');
  // 밑단 높이 아래로는 옷 표면이 없어야 함(뚜껑 제거)
  let below = 0;
  for (let i = 1; i < P.length; i += 3) if (P[i] < meta.backHemY - 1.5) below++;
  assert.equal(below, 0);
  assert.ok(mesh.shade.some((v) => v < 0.98), '여유 큰 옷 → 주름 음영');
});

test('주름 양은 끼임/여유 정도에 비례(여유 클수록 음영 변화 큼)', () => {
  const { input, body } = cached('male');
  const spread = (garment) => {
    const { mesh } = buildGarmentMesh({ body, height: input.height, shape: input, garment, structure: 'soft', fit: predictFit(body, garment) });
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
    // 둘레는 최소, 두께는 최대(원보다 두꺼운 불가능한 값 → 원으로 자름)
    ['male', {}, { chestCirc: clampKeys.chestCirc[0], chestDepth: clampKeys.chestDepth[1], waistCirc: clampKeys.waistCirc[0], bellyDepth: clampKeys.bellyDepth[1] }],
  ];
  for (const [gender, patch, override] of cases) {
    const input = { ...defaultBodyInput(axesData, gender), ...patch };
    const body = { ...computeMeasurements(axesData, input), ...override };
    const { mesh } = buildBodyMesh({ body, height: input.height, shape: input });
    assert.ok(mesh.positions.length > 0 && mesh.positions.every(Number.isFinite), `${gender} ${JSON.stringify(patch)} 몸`);
    const g = buildGarmentMesh({ body, height: input.height, shape: input, garment: OVERSIZED_XL, structure: 'structured', fit: predictFit(body, OVERSIZED_XL) });
    assert.ok(g.mesh.positions.length > 0 && g.mesh.positions.every(Number.isFinite), `${gender} ${JSON.stringify(patch)} 옷`);
  }
});
