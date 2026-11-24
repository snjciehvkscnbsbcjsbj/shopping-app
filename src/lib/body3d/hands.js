// 마네킹 손: 원본(MakeHuman) 손은 손가락이 벌어지고 꺾여 있어 어색함 → 손목 아래를 단순한 마네킹 손으로 바꿔 그림.
//   팔 메시를 손목 단면(평면)에서 정확히 자르고, 그 단면에서 손바닥으로 서서히 바뀌는 손목 + 납작한 손바닥
//   + 붙인 네 손가락 판(얕은 홈 3개) + 따로 떨어진 엄지를 SDF로 만들어 Surface Nets로 메시화해 붙임(매장 마네킹 손).
//   손바닥은 허벅지 쪽(몸 안쪽)을 향하고, 손가락은 손바닥 쪽으로 살짝 굽은 휴식 자세. 남녀 비율은 HAND_RATIO.
// 치수 맞춤·팔 간격 판정은 원본 정점으로 그대로(그림만 바뀜). 좌우 대칭이라 오른손(x > 0)만 만들고 |x|로 거울상.
import { roundBox, roundCone, custom, evalList, cullList } from './sdf.js';
import { meshScene, listScene } from './surfaceNets.js';
import { convexHull } from './meshSection.js';

/** 손 메시 격자(cm) */
export const HAND_GRID = 0.24;
/** 팔 메시를 자르는 위치(손목 고리 중심에서 손 쪽으로 cm) */
export const HAND_CUT = 0;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function ringCentroid(P, verts) {
  const c = [0, 0, 0];
  for (const i of verts) {
    c[0] += Math.abs(P[i * 3]);
    c[1] += P[i * 3 + 1];
    c[2] += P[i * 3 + 2];
  }
  return mul(c, 1 / verts.length);
}

/**
 * 오른손(x > 0) 기준 손 좌표계.
 *  cw: 손목 중심, u: 팔뚝 방향(손끝 쪽), w: 손바닥 너비 방향(엄지 쪽 = 앞), t: 손바닥이 보는 방향(몸 안쪽)
 *  width/thick: 손목 단면 폭·두께(cm)
 */
export function handFrame(model, P) {
  const rings = model.rings.right;
  const wr = rings.find((r) => Math.abs(r.d - model.wristD) < 1.3) ?? rings.at(-1);
  const up = rings.reduce((b, r) => (Math.abs(r.d - (model.wristD - 6)) < Math.abs(b.d - (model.wristD - 6)) ? r : b));
  const cw = ringCentroid(P, wr.v);
  const u = norm(sub(cw, ringCentroid(P, up.v)));
  // 손목 단면의 긴 축 = 손바닥 너비 방향. 앞(+z) 쪽을 엄지로
  const pts = Array.from(wr.v, (i) => sub([Math.abs(P[i * 3]), P[i * 3 + 1], P[i * 3 + 2]], cw));
  const zAxis = norm(sub([0, 0, 1], mul(u, u[2])));
  const tAxis0 = norm(cross(u, zAxis));
  let sxx = 0, sxy = 0, syy = 0;
  for (const q of pts) {
    const a = dot(q, zAxis), b = dot(q, tAxis0);
    sxx += a * a; sxy += a * b; syy += b * b;
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let w = norm(add(mul(zAxis, Math.cos(ang)), mul(tAxis0, Math.sin(ang))));
  if (w[2] < 0) w = mul(w, -1);
  let t = norm(cross(u, w));
  if (t[0] > 0) t = mul(t, -1); // 몸 안쪽(−x)
  const ext = (axis) => {
    let lo = Infinity, hi = -Infinity;
    for (const q of pts) { const v = dot(q, axis); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return hi - lo;
  };
  return { cw, u, w, t, width: ext(w), thick: ext(t) };
}

/** 볼록 다각형(점 [[a, b], …], 순서 무관하게 볼록 껍질 순)까지 부호 거리(안쪽 음수) */
function polySignedDistance(poly, a, b) {
  const n = poly.length;
  let minD = Infinity, inside = true;
  for (let k = 0; k < n; k++) {
    const [x0, y0] = poly[k];
    const [x1, y1] = poly[(k + 1) % n];
    const ex = x1 - x0, ey = y1 - y0;
    const l2 = ex * ex + ey * ey || 1e-9;
    const h = Math.min(1, Math.max(0, ((a - x0) * ex + (b - y0) * ey) / l2));
    minD = Math.min(minD, Math.hypot(a - x0 - ex * h, b - y0 - ey * h));
    // 볼록 껍질(반시계) 기준으로 바깥쪽이면 inside 아님
    if (ex * (b - y0) - ey * (a - x0) < 0) inside = false;
  }
  return inside ? -minD : minD;
}

/** 남녀 손 비율(키 H 대비). 손 길이 = 손목 가운데 ~ 가운뎃손가락 끝 */
export const HAND_RATIO = {
  male: { length: 0.108, palmW: 0.048, palmT: 0.0158 },
  female: { length: 0.104, palmW: 0.044, palmT: 0.0145 },
};
/** 손바닥(손목 ~ 손가락 뿌리) 길이 / 손 길이 */
const PALM_SHARE = 0.52;

/** 2D 타원(반지름 rx, ry)까지 근사 거리(안쪽 음수) */
function ellipseDistance(a, b, rx, ry) {
  const k0 = Math.hypot(a / rx, b / ry);
  const k1 = Math.hypot(a / (rx * rx), b / (ry * ry));
  if (k1 < 1e-9) return -Math.min(rx, ry);
  return (k0 * (k0 - 1)) / k1;
}

/**
 * 오른손 도형 목록(SDF) — 매장 마네킹 손: 납작한 손바닥 + 붙인 네 손가락 판(두 마디, 안으로 살짝 굽음, 끝이 좁고 둥긂,
 * 손가락 사이 얕은 홈 3개) + 따로 떨어진 엄지(손바닥 옆에서 검지 쪽으로).
 * section: 팔을 자른 단면(w, t 좌표 볼록 다각형). 손목은 이 단면에서 손바닥 단면으로 서서히 바뀌어 단차가 없음.
 */
export function handPrims(F, H, section, gender = 'male') {
  const R = HAND_RATIO[gender] ?? HAND_RATIO.male;
  const { cw, w, t } = F;
  const u = F.u; // 손바닥은 팔뚝을 그대로 이어감(굽힘은 손가락에서)
  const tt = norm(sub(t, mul(u, dot(t, u))));
  const ww = norm(cross(tt, u));
  const W = mul(ww, dot(ww, w) < 0 ? -1 : 1);
  const M = (a, b, c) => ({ m: [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]] }); // 열 = 로컬 축(t, u, w)
  const at = (s, a = 0, b = 0) => add(cw, add(mul(u, s), add(mul(W, a), mul(tt, b))));
  const bendTo = (deg) => {
    const r = (deg * Math.PI) / 180;
    return norm(add(mul(u, Math.cos(r)), mul(tt, Math.sin(r))));
  };
  const frontOf = (d) => norm(sub(tt, mul(d, dot(tt, d))));

  const handLen = R.length * H * 1.035; // 손가락을 굽힌 만큼(직선 거리가 줄어듦) 보정
  const palmLen = PALM_SHARE * handLen;
  const fingLen = handLen - palmLen;
  const palmW = R.palmW * H;
  const palmT = R.palmT * H;

  // ① 손목 + 손바닥 한 덩어리: 자른 팔 단면을 손 쪽으로 밀어내며 폭은 손바닥 폭으로, 두께는 손바닥 두께로 서서히 바꾸고
  //    (손바닥 길이의 45%에서 다 바뀜) 그 단면 그대로 손가락 뿌리까지. 단면(s = HAND_CUT)에서는 팔과 같은 크기(단차 없음),
  //    위쪽(팔 속)은 0.12cm 안으로 숨김
  const c0 = HAND_CUT;
  const sMorph = c0 + 0.45 * palmLen;
  const sEnd = c0 + palmLen;
  const s0 = c0 - 1.5;
  const sw1 = palmW / F.width, st1 = palmT / F.thick;
  // 단면 중심(다각형 꼭짓점 평균): 손바닥 쪽은 이 중심의 매끈한 타원으로 바뀜(손목 다각형의 각진 면이 손바닥에 줄무늬로 남지 않게)
  const cA = section.reduce((a, p) => a + p[0], 0) / section.length;
  const cB = section.reduce((a, p) => a + p[1], 0) / section.length;
  const sTaper = c0 + 0.72 * palmLen;
  const heel = custom(
    (x, y, z) => {
      const q = [x - cw[0], y - cw[1], z - cw[2]];
      const s = dot(q, F.u);
      const e = smooth(c0, sMorph, s);
      // 손가락 뿌리 쪽 끝은 손가락 판 크기로 좁아지고 끝 모서리는 둥글게(손가락과 이어지는 곳에 턱이 없게)
      const e2 = smooth(sTaper, sEnd, s);
      const sw = (1 + (sw1 - 1) * e) * (1 - 0.08 * e2), st = (1 + (st1 - 1) * e) * (1 - 0.18 * e2);
      const grow = -0.12 * (1 - smooth(c0 - 0.7, c0 - 0.05, s)) - 0.45 * smooth(sEnd - 1.0, sEnd, s);
      const a = dot(q, F.w), b = dot(q, F.t);
      const dPoly = polySignedDistance(section, a / sw, b / st) * Math.min(sw, st);
      const dEll = ellipseDistance(a - cA, b - cB, (F.width / 2) * sw, (F.thick / 2) * st);
      const d2 = dPoly + (dEll - dPoly) * e - grow;
      const dy = Math.max(s0 - s, s - sEnd);
      if (dy > 0) return d2 > 0 ? Math.hypot(d2, dy) : dy;
      return Math.max(d2, dy);
    },
    sub(cw, [9, 9, 9]),
    add(cw, [9, 9, 9]),
    { k: 0.01, slack: 0.4 },
  );

  const pB = sEnd;

  // ③ 네 손가락: 붙인 판 두 마디(뿌리 10°, 끝 26° 손바닥 쪽으로 굽음), 끝으로 갈수록 좁고 얇아지고 끝은 둥긂
  const knuckle = at(pB - 0.8, -palmW * 0.03, 0);
  const d1 = bendTo(10), d2 = bendTo(26);
  const L1 = 0.56 * fingLen, L2 = fingLen - L1;
  const w1 = 0.9 * palmW, w2 = 0.8 * palmW;
  const f1 = 0.8 * palmT, f2 = 0.64 * palmT;
  const r1 = f1 * 0.49, r2 = f2 * 0.49;
  const mid = add(knuckle, mul(d1, L1));
  const seg1 = roundBox(add(knuckle, mul(d1, L1 / 2)), [f1 / 2 - r1, L1 / 2, w1 / 2 - r1], r1, M(frontOf(d1), d1, W), { k: 1.0 });
  const seg2 = roundBox(add(mid, mul(d2, L2 / 2 - r2 * 0.5)), [f2 / 2 - r2, L2 / 2 - r2 * 0.5, w2 / 2 - r2], r2, M(frontOf(d2), d2, W), { k: 0.6 });
  // 손가락 사이 얕은 홈 3개(손등·손바닥 양쪽, 폭 약 0.5cm·깊이 약 0.07cm). 두 마디 경계(mid)에서 꺾임
  const GR = 0.4, GOUT = GR - 0.07;
  const grooves = [];
  for (const o of [-0.25, 0, 0.25]) {
    for (const side of [1, -1]) {
      const a0 = add(add(knuckle, mul(d1, 1.2)), add(mul(W, o * w1), mul(frontOf(d1), side * (f1 / 2 + GOUT))));
      const am = add(add(mid, mul(W, (o * (w1 + w2)) / 2)), mul(frontOf(d1), side * ((f1 + f2) / 4 + GOUT)));
      const a1 = add(add(mid, mul(d2, L2 - r2 * 2.2)), add(mul(W, o * w2), mul(frontOf(d2), side * (f2 / 2 + GOUT))));
      grooves.push(roundCone(a0, am, GR, GR, { op: 1, k: 0.3 }), roundCone(am, a1, GR, GR, { op: 1, k: 0.3 }));
    }
  }

  // ④ 엄지: 손바닥 옆 엄지 쪽(앞) 뿌리에서 손끝 방향으로, 살짝 앞·손바닥 쪽으로 나와 검지 쪽으로 붙음. 손가락과는 떨어져 있음
  const fwd = norm(sub([0, 0, 1], mul(u, u[2])));
  const TA = at(c0 + 0.32 * palmLen, palmW * 0.4, palmT * 0.2);
  const TB = add(TA, mul(norm(add(add(mul(u, 0.85), mul(fwd, 0.25)), mul(tt, 0.15))), 0.028 * H));
  const TC = add(TB, mul(norm(add(add(mul(u, 0.95), mul(fwd, -0.05)), mul(tt, 0.22))), 0.022 * H));
  const thumb1 = roundCone(TA, TB, palmT * 0.46, palmT * 0.38, { k: 1.2 });
  const thumb2 = roundCone(TB, TC, palmT * 0.38, palmT * 0.31, { k: 0.5 });

  return [heel, seg1, seg2, ...grooves, thumb1, thumb2];
}

/**
 * 몸 메시(positions, normals, indices) → 손을 바꾼 메시.
 * 팔 정점(seg > 0) 중 손목 평면(s = HAND_CUT) 너머는 버리고, 평면을 가로지르는 삼각형은 평면에서 잘라 새 정점을 만듦.
 * @returns {{ positions, normals, indices, hand: { vertices, triangles }, section }}
 */
export function replaceHands(model, positions, normals, indices, height, h = HAND_GRID) {
  const F = handFrame(model, positions);
  const n = positions.length / 3;
  const reach = 0.2 * height;
  // 정점마다 손목 평면 기준 높이(팔이 아니거나 멀면 −∞)
  const s = new Float32Array(n).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    if (!model.seg[i]) continue;
    const q = [Math.abs(positions[i * 3]) - F.cw[0], positions[i * 3 + 1] - F.cw[1], positions[i * 3 + 2] - F.cw[2]];
    if (Math.hypot(...q) < reach) s[i] = dot(q, F.u) - HAND_CUT;
  }
  const outP = Array.from(positions);
  const outN = Array.from(normals);
  const edgeVert = new Map();
  const section = [];
  const cutVertex = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (edgeVert.has(key)) return edgeVert.get(key);
    const f = s[a] / (s[a] - s[b]);
    const v = outP.length / 3;
    const p = [0, 1, 2].map((k) => positions[a * 3 + k] + (positions[b * 3 + k] - positions[a * 3 + k]) * f);
    const nn = norm([0, 1, 2].map((k) => normals[a * 3 + k] + (normals[b * 3 + k] - normals[a * 3 + k]) * f));
    outP.push(...p);
    outN.push(...nn);
    edgeVert.set(key, v);
    if (p[0] > 0) {
      const q = sub(p, F.cw);
      section.push(dot(q, F.w), dot(q, F.t));
    }
    return v;
  };
  const keep = [];
  for (let t = 0; t < indices.length; t += 3) {
    const tri = [indices[t], indices[t + 1], indices[t + 2]];
    const above = tri.map((i) => s[i] > 0);
    const na = above.filter(Boolean).length;
    if (na === 0) { keep.push(...tri); continue; }
    if (na === 3) continue;
    // 감는 순서를 유지하며 아래(남길) 쪽만 남김
    const r = [0, 1, 2];
    while (!(na === 1 ? above[r[0]] : !above[r[0]])) r.push(r.shift());
    const [i0, i1, i2] = r.map((k) => tri[k]);
    if (na === 1) {
      // i0만 위: (i1, i2)는 남기고 i0 쪽 두 모서리에서 자름
      const a = cutVertex(i0, i1), b = cutVertex(i0, i2);
      keep.push(a, i1, i2, a, i2, b);
    } else {
      // i0만 아래
      const a = cutVertex(i0, i1), b = cutVertex(i0, i2);
      keep.push(i0, a, b);
    }
  }
  const sectionPoly = convexHull(section);
  const list = handPrims(F, height, sectionPoly, model.gender);
  const hand = meshScene(listScene(list, { cullList, evalList }), h);
  const nb = outP.length / 3;
  const P = new Float32Array(outP.length + hand.positions.length);
  P.set(outP);
  P.set(hand.positions, outP.length);
  const N = new Float32Array(P.length);
  N.set(outN);
  N.set(hand.normals, outN.length);
  const I = new Uint32Array(keep.length + hand.indices.length);
  I.set(keep);
  for (let k = 0; k < hand.indices.length; k++) I[keep.length + k] = hand.indices[k] + nb;
  return { positions: P, normals: N, indices: I, hand: { vertices: hand.positions.length / 3, triangles: hand.indices.length / 3 }, section: sectionPoly, frame: F };
}
