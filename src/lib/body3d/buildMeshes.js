// Worker(및 테스트)에서 부르는 진입점: 치수 → 몸 메시 / 옷 메시.
// 몸: MakeHuman 마네킹(public/models/{gender}.glb)을 치수 표에 맞춰 변형(mannequin.js).
// 옷: 맞춘 몸을 재서 만든 설계도(meshPlan.js) → 옷 SDF → Surface Nets.
import { meshScene } from './surfaceNets.js';
import { fitMannequin, vertexNormals } from './mannequin.js';
import { buildMeshPlan } from './meshPlan.js';
import { buildGarmentPlan, garmentScene, applyWrinkles } from './garmentPlan.js';

/** 옷 격자 간격(cm). 작을수록 매끈하지만 느림 */
export const GARMENT_GRID = 0.8;

// 같은 체형을 몸·옷에서 여러 번 맞추지 않게(Worker마다) 최근 결과 몇 개 보관
const fitCache = new Map();
export function cachedFit(model, body, height, shape = {}) {
  const key = JSON.stringify([model.gender, body, height, shape.muscleMass, shape.bodyFat, shape.torsoDepth, shape.shoulderFrame]);
  if (fitCache.has(key)) {
    const v = fitCache.get(key);
    fitCache.delete(key);
    fitCache.set(key, v);
    return v;
  }
  const fit = fitMannequin(model, body, height, shape);
  fitCache.set(key, fit);
  while (fitCache.size > 6) fitCache.delete(fitCache.keys().next().value);
  return fit;
}

const round1 = (n) => Math.round(n * 10) / 10;

export function buildBodyMesh(model, { body, height, shape }) {
  const fit = cachedFit(model, body, height, shape);
  const positions = Float32Array.from(fit.positions);
  return {
    mesh: { positions, normals: vertexNormals(positions, model.indices), indices: Uint32Array.from(model.indices) },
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
export function buildGarmentMesh(model, { body, height, shape, garment, structure, fit, referenceBody, h = GARMENT_GRID }) {
  const plan = buildMeshPlan(model, cachedFit(model, body, height, shape));
  const referencePlan = referenceBody ? buildMeshPlan(model, cachedFit(model, referenceBody, height, { gender: shape?.gender })) : null;
  const gp = buildGarmentPlan(plan, body, garment, { structure, fit, referencePlan });
  const mesh = meshScene(garmentScene(gp), h);
  applyWrinkles(mesh, gp);
  return { mesh, meta: gp.meta, gp };
}

/** postMessage로 넘길 때 복사 없이 옮길 버퍼 목록 */
export function transferables(mesh) {
  return [mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer, mesh.rim?.buffer, mesh.shade?.buffer].filter(Boolean);
}
