// 맞춘 마네킹(fitMannequin 결과) → 옷 계산용 몸 설계도.
// 옷 계산(garmentPlan)이 쓰는 것: 기준점 높이 L, 몸통 단면(볼록 껍질), 팔 단면, 팔 중심선, 어깨·목·팔 크기.
import { makeSlicer, convexHull, hullBounds } from './meshSection.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 팔 중심선 폴리라인: 길이 t에서의 점·방향·팔 반지름 */
function axisTools(axis) {
  const T = axis.map((a) => a.t);
  const seg = (t) => {
    let k = 0;
    while (k < axis.length - 2 && T[k + 1] < t) k++;
    return k;
  };
  const pointAt = (t) => {
    if (t <= 0) {
      const d = dirAt(0);
      return [axis[0].p[0] + d[0] * t, axis[0].p[1] + d[1] * t, axis[0].p[2] + d[2] * t];
    }
    const k = seg(t);
    const a = axis[k], b = axis[k + 1];
    const s = clamp((t - a.t) / (b.t - a.t || 1), 0, 1.5 + (t - b.t) / (b.t - a.t || 1));
    return [a.p[0] + (b.p[0] - a.p[0]) * s, a.p[1] + (b.p[1] - a.p[1]) * s, a.p[2] + (b.p[2] - a.p[2]) * s];
  };
  // 방향은 앞뒤 2.5cm 평균(고리 중심 잡음 완화)
  const dirAt = (t) => {
    const k0 = seg(Math.max(0, t - 2.5)), k1 = seg(t + 2.5);
    const a = axis[k0].p, b = axis[Math.min(axis.length - 1, k1 + 1)].p;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...d) || 1;
    return [d[0] / l, d[1] / l, d[2] / l];
  };
  const radiusAt = (t) => {
    const k = seg(t);
    const a = axis[k], b = axis[k + 1];
    const s = clamp((t - a.t) / (b.t - a.t || 1), 0, 1);
    return a.r + (b.r - a.r) * s;
  };
  /** 점 p의 중심선 좌표: t, 중심선까지 거리, 중심선 둘레 각 */
  const project = (p) => {
    let best = Infinity, bt = 0, bq = axis[0].p;
    for (let k = 0; k < axis.length - 1; k++) {
      const a = axis[k].p, b = axis[k + 1].p;
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
      const s = clamp(((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2, 0, 1);
      const q = [a[0] + ab[0] * s, a[1] + ab[1] * s, a[2] + ab[2] * s];
      const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
      if (d < best) { best = d; bt = axis[k].t + s * (axis[k + 1].t - axis[k].t); bq = q; }
    }
    return { t: bt, dist: Math.sqrt(best), phi: Math.atan2(p[2] - bq[2], p[0] - bq[0]) };
  };
  return { pointAt, dirAt, radiusAt, project, length: T[T.length - 1] };
}

/**
 * @param model  prepareModel 결과
 * @param fit    fitMannequin 결과
 */
export function buildMeshPlan(model, fit) {
  const P = fit.positions;
  const L = { ...fit.L };
  const torsoSlice = makeSlicer(P, model.torsoTris);
  const armSlice = makeSlicer(P, model.armTris[1]);
  const cache = new Map();
  const torsoAt = (y) => {
    const key = Math.round(y * 20);
    if (!cache.has(key)) {
      const hull = convexHull(torsoSlice(y));
      if (!hull.length) cache.set(key, null);
      else {
        const b = hullBounds(hull);
        cache.set(key, { hull, front: b.maxZ, back: b.minZ, half: Math.max(b.maxX, -b.minX), zc: (b.maxZ + b.minZ) / 2 });
      }
    }
    return cache.get(key);
  };
  /** 오른쪽 팔(손 포함) 단면 볼록 껍질 */
  const armAt = (y) => convexHull(armSlice(y));
  const inRange = (y) => clamp(y, L.crotch, L.neckBase);
  const frontAt = (y) => torsoAt(inRange(y))?.front ?? 0;
  const backAt = (y) => torsoAt(inRange(y))?.back ?? 0;
  const halfAt = (y) => torsoAt(inRange(y))?.half ?? 10;

  const ax = fit.arm;
  const tools = axisTools(ax.axis);
  const upperLen = ax.wristT * 0.53;
  const shoulderSec = torsoAt(L.shoulder - 2);
  return {
    gender: model.gender,
    L,
    torsoAt,
    armAt,
    frontAt,
    backAt,
    halfAt,
    shX: fit.sp.x,
    /** 만든 몸의 팔길이(어깨 끝점 ~ 손목). 치수 표 팔길이와 다르면 소매 길이를 이 비율로 옮겨 그림 */
    armLength: fit.measured.armLength,
    armR: fit.armR,
    neckR: fit.sp.neckCirc / (2 * Math.PI),
    neckZc: fit.sp.neckZc,
    shoulderZc: shoulderSec ? shoulderSec.zc : fit.sp.neckZc,
    arm: {
      J: ax.axis[0].p,
      W: ax.wrist,
      wristT: ax.wristT,
      upperLen,
      foreLen: ax.wristT - upperLen,
      ...tools,
    },
  };
}
