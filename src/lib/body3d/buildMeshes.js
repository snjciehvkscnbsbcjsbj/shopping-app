// Worker(및 테스트)에서 부르는 진입점: 치수 → 몸 메시 / 옷 메시.
import * as sdf from './sdf.js';
import { meshScene, listScene } from './surfaceNets.js';
import { buildBodyPlan } from './bodyPlan.js';
import { buildGarmentPlan, garmentScene, applyWrinkles } from './garmentPlan.js';

/** 격자 간격(cm). 작을수록 매끈하지만 느림 */
export const BODY_GRID = 0.75;
export const GARMENT_GRID = 0.8;

export function buildBodyMesh({ body, height, shape, h = BODY_GRID }) {
  const plan = buildBodyPlan(body, height, shape);
  const mesh = meshScene(listScene(plan.prims, sdf), h);
  const { L } = plan;
  return {
    mesh,
    meta: {
      height,
      chestY: L.chest,
      bellyY: L.belly,
      chestDepth: body.chestDepth,
      bellyDepth: body.bellyDepth,
    },
  };
}

/**
 * referenceBody: 같은 성별·키의 표준 체형 치수(모든 축 '보통'). 옷 패턴은 표준 체형에 맞춰져 있다고 보고
 * 앞 기장 들림을 그 대비로 계산함.
 */
export function buildGarmentMesh({ body, height, shape, garment, structure, fit, referenceBody, h = GARMENT_GRID }) {
  const plan = buildBodyPlan(body, height, shape);
  const referencePlan = referenceBody ? buildBodyPlan(referenceBody, height, { gender: shape?.gender }) : null;
  const gp = buildGarmentPlan(plan, body, garment, { structure, fit, referencePlan });
  const mesh = meshScene(garmentScene(gp), h);
  applyWrinkles(mesh, gp);
  return { mesh, meta: gp.meta };
}

/** postMessage로 넘길 때 복사 없이 옮길 버퍼 목록 */
export function transferables(mesh) {
  return [mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer, mesh.rim.buffer, mesh.shade?.buffer].filter(Boolean);
}
