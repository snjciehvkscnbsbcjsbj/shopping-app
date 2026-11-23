// 마네킹 손: 원본(MakeHuman) 손은 손가락이 벌어지고 꺾여 있어 어색함 → 손목 아래를 단순한 마네킹 손으로 바꿔 그림.
//   팔 메시를 손목 단면(평면)에서 정확히 자르고, 그 잘린 단면을 그대로 이어 받는 손목 기둥 + 손바닥(둥근 상자)
//   + 모은 손가락 덩어리 + 엄지를 SDF로 만들어 Surface Nets로 메시화해 붙임(마네킹 손목 이음선처럼 보임).
//   손바닥은 허벅지 쪽(몸 안쪽)을 향하고, 손가락은 손바닥 쪽으로 살짝 굽힘.
// 치수 맞춤·팔 간격 판정은 원본 정점으로 그대로(그림만 바뀜). 좌우 대칭이라 오른손(x > 0)만 만들고 |x|로 거울상.
import { roundBox, roundCone, custom, evalList, cullList } from './sdf.js';
import { meshScene, listScene } from './surfaceNets.js';
import { convexHull } from './meshSection.js';

/** 손 메시 격자(cm) */
export const HAND_GRID = 0.3;
/** 팔 메시를 자르는 위치(손목 고리 중심에서 손 쪽으로 cm) */
export const HAND_CUT = 0;
/** 손목 이음선: 손목 기둥이 잘린 팔 단면보다 이만큼(cm) 바깥 */
const SEAM = 0.07;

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

/**
 * 오른손 도형 목록(SDF). 키 H(cm)로 손 길이를, 손목 굵기로 손바닥 크기를 정함.
 * section: 팔을 자른 단면(w, t 좌표 볼록 다각형, 손목 기둥이 이어 받음)
 */
export function handPrims(F, H, section) {
  const { cw, w, t } = F;
  // 손은 팔뚝 방향에서 아래로 조금 더 떨어뜨림(손목이 자연스럽게 펴진 자세)
  const u = norm(add(F.u, [0, -0.35, 0]));
  const tt = norm(sub(t, mul(u, dot(t, u))));
  const ww = norm(cross(tt, u));
  const W = mul(ww, dot(ww, w) < 0 ? -1 : 1);
  const M = (a, b, c) => ({ m: [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]] }); // 열 = 로컬 축(t, u, w)
  const at = (s, a = 0, b = 0) => add(cw, add(mul(u, s), add(mul(W, a), mul(tt, b))));

  const palmLen = 0.054 * H;
  const palmW = Math.max(F.width * 1.18, 0.036 * H);
  const palmT = Math.max(F.thick * 0.8, 0.016 * H);
  const fingLen = 0.05 * H;
  const fingT = palmT * 0.84;

  // ① 손목 기둥: 자른 단면을 팔뚝 방향(F.u)으로 밀어냄. 단면 위(팔 쪽)는 팔 속에 숨고(−0.15cm),
  //    단면에서는 SEAM만큼 바깥(얇은 이음선), 손 쪽 끝은 좁아지며 손바닥에 섞임
  const U0 = F.u;
  const c0 = HAND_CUT;
  const s0 = c0 - 1.5, s1 = c0 + 1.1;
  const grow = (s) => -0.15 + (SEAM + 0.15) * smooth(c0 - 0.5, c0, s) - 0.5 * smooth(c0 + 0.25, s1, s);
  const stub = custom(
    (x, y, z) => {
      const q = [x - cw[0], y - cw[1], z - cw[2]];
      const s = dot(q, U0);
      const d2 = polySignedDistance(section, dot(q, F.w), dot(q, F.t)) - grow(s);
      const dy = Math.max(s0 - s, s - s1);
      if (dy > 0) return d2 > 0 ? Math.hypot(d2, dy) : dy;
      return Math.max(d2, dy);
    },
    sub(cw, [7, 7, 7]),
    add(cw, [7, 7, 7]),
    { k: 0.01, slack: 0.3 },
  );

  // ② 손바닥: 두께 방향은 완전히 둥근(알약 단면) 상자. 손목 기둥과 넓게 섞어 턱이 없게
  const rPalm = palmT / 2;
  const palm = roundBox(at(c0 + 0.4 + palmLen / 2, 0, 0), [0.01, palmLen / 2 - rPalm * 0.6, palmW / 2 - rPalm], rPalm, M(tt, u, W), { k: 2.0 });

  // ③ 모은 손가락: 손바닥 쪽(tt)으로 12° 굽힌 한 덩어리
  const bend = (12 * Math.PI) / 180;
  const uf = norm(add(mul(u, Math.cos(bend)), mul(tt, Math.sin(bend))));
  const tf = norm(sub(tt, mul(uf, dot(tt, uf))));
  const base = at(c0 + 0.4 + palmLen - 1.2, -palmW * 0.02, palmT * 0.06);
  const rF = fingT / 2;
  const fingers = roundBox(add(base, mul(uf, fingLen * 0.5 - rF * 0.4)), [0.01, fingLen * 0.5 - rF * 0.6, palmW * 0.45 - rF], rF, M(tf, uf, W), { k: 2.6 });

  // ④ 엄지: 손바닥 앞쪽(검지 쪽) 가장자리를 따라 손가락 쪽으로, 손바닥 면에 붙임
  const thumbA = at(c0 + 0.4 + palmLen * 0.18, palmW * 0.36, palmT * 0.12);
  const thumbDir = norm(add(add(mul(u, 0.95), mul(W, 0.06)), mul(tt, 0.18)));
  const thumbB = add(thumbA, mul(thumbDir, 0.034 * H));
  const thumb = roundCone(thumbA, thumbB, palmT * 0.38, palmT * 0.32, { k: 1.4 });

  return [stub, palm, fingers, thumb];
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
  const list = handPrims(F, height, sectionPoly);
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
