// Worker(및 테스트)에서 부르는 진입점: 치수 → 몸 메시 / 옷 메시.
// 몸: MakeHuman 마네킹(public/models/{gender}.glb)을 치수 표에 맞춰 변형(mannequin.js).
// 옷: 맞춘 몸을 재서 만든 설계도(meshPlan.js) → 옷 SDF → Surface Nets.
import { meshScene } from './surfaceNets.js';
import { fitMannequin, vertexNormals } from './mannequin.js';
import { replaceHands } from './hands.js';
import { buildMeshPlan } from './meshPlan.js';
import { buildGarmentPlan, garmentScene, applyWrinkles } from './garmentPlan.js';
import { buildLowerPlan, buildPelvisProfile, buildBottomPlan, bottomScene, buildShoePlan, shoeScene } from './lowerPlan.js';

/** 옷 격자 간격(cm). 작을수록 매끈하지만 느림 */
export const GARMENT_GRID = 0.8;

// 같은 체형을 몸·옷에서 여러 번 맞추지 않게(Worker마다) 최근 결과 몇 개 보관
const fitCache = new Map();
export function cachedFit(model, body, height, shape = {}) {
  // shape.armDownDeg / shape.legacyArmGap: 팔 각도 비교용(없으면 mannequin.js 기본값)
  const armOpts = { armDownDeg: shape.armDownDeg, legacyArmGap: shape.legacyArmGap };
  const key = JSON.stringify([model.gender, body, height, shape.muscleMass, shape.bodyFat, shape.torsoDepth, shape.shoulderFrame, armOpts.armDownDeg, armOpts.legacyArmGap]);
  if (fitCache.has(key)) {
    const v = fitCache.get(key);
    fitCache.delete(key);
    fitCache.set(key, v);
    return v;
  }
  const fit = fitMannequin(model, body, height, shape, armOpts);
  fitCache.set(key, fit);
  while (fitCache.size > 6) fitCache.delete(fitCache.keys().next().value);
  return fit;
}

const round1 = (n) => Math.round(n * 10) / 10;

export function buildBodyMesh(model, { body, height, shape }) {
  const fit = cachedFit(model, body, height, shape);
  const positions = Float32Array.from(fit.positions);
  let mesh = { positions, normals: vertexNormals(positions, model.indices), indices: Uint32Array.from(model.indices) };
  // 손: 손가락이 벌어진 원본 대신 단순한 마네킹 손(shape.meshHands면 원본 그대로 — 비교용)
  if (!shape?.meshHands) {
    const r = replaceHands(model, mesh.positions, mesh.normals, mesh.indices, height);
    mesh = { positions: r.positions, normals: r.normals, indices: r.indices };
  }
  return {
    mesh,
    meta: {
      height,
      chestY: fit.L.chest,
      bellyY: fit.L.belly,
      chestDepth: body.chestDepth,
      bellyDepth: body.bellyDepth,
      measured: Object.fromEntries(Object.entries(fit.measured).map(([k, v]) => [k, k === 'headRatio' ? Math.round(v * 1000) / 1000 : round1(v)])),
      weights: fit.params.q.map((v) => Math.round(v * 100) / 100),
    },
  };
}

/**
 * referenceBody: 같은 성별·키의 표준 체형 치수(모든 축 '보통'). 옷 패턴은 표준 체형에 맞춰져 있다고 보고
 * 앞 기장 들림을 그 대비로 계산함.
 */
export function buildGarmentMesh(model, { body, height, shape, garment, structure, fit, referenceBody, under, h = GARMENT_GRID }) {
  const fitted = cachedFit(model, body, height, shape);
  const plan = buildMeshPlan(model, fitted);
  const referencePlan = referenceBody ? buildMeshPlan(model, cachedFit(model, referenceBody, height, { gender: shape?.gender })) : null;
  // 하의를 같이 입으면 하의 허리·엉덩이 판 바깥면 위로 상의를 덮음
  const underlay = under?.garment ? buildPelvisProfile(plan, lowerPlanOf(model, fitted), body, under.garment).at : null;
  const gp = buildGarmentPlan(plan, body, garment, { structure, fit, referencePlan, underlay });
  const mesh = meshScene(garmentScene(gp), h);
  applyWrinkles(mesh, gp);
  return { mesh, meta: gp.meta, gp };
}

const lowerCache = new WeakMap();
function lowerPlanOf(model, fitted) {
  if (!lowerCache.has(fitted)) lowerCache.set(fitted, buildLowerPlan(model, fitted));
  return lowerCache.get(fitted);
}

const flatShade = (mesh) => {
  mesh.shade = new Float32Array(mesh.positions.length / 3).fill(1);
  return mesh;
};

/** 하의: { body, height, shape, garment(하의 실측), fit(predictBottomFit) } */
export function buildBottomMesh(model, { body, height, shape, garment, fit, h = GARMENT_GRID }) {
  const fitted = cachedFit(model, body, height, shape);
  const bp = buildBottomPlan(buildMeshPlan(model, fitted), lowerPlanOf(model, fitted), body, garment, { fit });
  const mesh = flatShade(meshScene(bottomScene(bp), h));
  return { mesh, meta: bp.meta, bp };
}

/** 신발: { body, height, shape, shoe: { mm, articleType }, fit(사이즈 판정) }. 신발은 작아서 격자를 더 촘촘히 */
export function buildShoeMesh(model, { body, height, shape, shoe, fit, h = GARMENT_GRID * 0.6 }) {
  const fitted = cachedFit(model, body, height, shape);
  const sp = buildShoePlan(lowerPlanOf(model, fitted), body, shoe, { fit });
  const mesh = flatShade(meshScene(shoeScene(sp), h));
  return { mesh, meta: sp.meta, sp };
}

/** Worker 요청 종류 → 만드는 함수 */
export const BUILDERS = {
  body: buildBodyMesh,
  garment: buildGarmentMesh,
  bottom: buildBottomMesh,
  shoes: buildShoeMesh,
};

/** postMessage로 넘길 때 복사 없이 옮길 버퍼 목록 */
export function transferables(mesh) {
  return [mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer, mesh.rim?.buffer, mesh.shade?.buffer].filter(Boolean);
}
