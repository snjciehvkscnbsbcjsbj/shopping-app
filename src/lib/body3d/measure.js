// 만들어진 SDF 몸을 실제로 재는 도구(줄자·캘리퍼스 흉내). 몸 보정, 옷 단면, 테스트에서 공용.
import { evalList } from './sdf.js';

/** 몸판 단면 각도 수(0 = 정면 ~ π = 뒤, 오른쪽 절반) */
export const NA = 25;
export const thetaOf = (i) => (i / (NA - 1)) * Math.PI;

/** 높이 y 근처에 걸치는 더하기 도형만(측정 속도용) */
export function sliceList(list, y, margin = 2) {
  return list.filter((p) => p.op === 0 && p.min[1] - p.k - margin <= y && p.max[1] + p.k + margin >= y);
}

/** 중심 o에서 (sinθ, 0, cosθ) 방향으로 몸 밖으로 나가는 거리. 시작점이 밖이면 0 */
export function exitRadius(fn, o, theta, guess = 10) {
  const dx = Math.sin(theta), dz = Math.cos(theta);
  const at = (r) => fn(o[0] + dx * r, o[1], o[2] + dz * r);
  if (at(0) > 0) return 0;
  let lo = 0, hi = Math.max(1, guess);
  let v = at(hi), n = 0;
  while (v <= 0 && n++ < 12) { lo = hi; hi *= 1.5; v = at(hi); }
  if (v <= 0) return hi;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) > 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

/** 극좌표 단면(오른쪽 절반 각도 → 반지름)의 전체 둘레. 오목한 곳은 줄자처럼 건너뜀 */
export function polarPerimeter(rs) {
  let len = 0;
  for (let i = 1; i < NA; i++) {
    const a = thetaOf(i - 1), b = thetaOf(i);
    len += Math.hypot(rs[i] * Math.sin(b) - rs[i - 1] * Math.sin(a), rs[i] * Math.cos(b) - rs[i - 1] * Math.cos(a));
  }
  return len * 2;
}

/** 높이 y, 중심 z=zc에서 NA 방향으로 잰 몸 단면 반지름 */
export function probeSection(list, y, zc, guess = 12) {
  const l = sliceList(list, y);
  const rs = new Float32Array(NA);
  if (!l.length) return rs;
  const fn = (x, yy, z) => evalList(l, x, yy, z);
  for (let i = 0; i < NA; i++) rs[i] = exitRadius(fn, [0, y, zc], thetaOf(i), guess);
  return rs;
}
