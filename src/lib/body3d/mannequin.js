// MakeHuman 기반 마네킹: base + morph target 가중치 + 부드러운 변형 → 치수 표에 맞는 몸.
//
// 순서: ① morph(근육·체지방·몸통 두께·어깨) ② 치수 맞춤 보정(가슴·배 높이 가로/앞뒤, 어깨 가로)
//       ③ 팔 벌림(몸통과 겹치지 않게) ④ 팔 길이 ⑤ 상체 길이(몸통만 세로) ⑥ 머리 크기(목 기준) ⑦ 키(전체 비율 유지)
// 치수 맞춤: 만들어진 몸을 실제로 재서(가슴둘레·허리둘레·가슴 두께·배 두께·어깨너비·팔둘레)
//           morph 가중치를 최소제곱으로 풀고(체형 축 단계를 사전값으로), 남은 차이만 보정으로 메움.
// 좌표: cm, 바닥 y=0, 위 +y, 앞 +z, 옆 +x. 메시는 좌우 대칭(빌드 단계에서 맞춤).
import { section, slicePoints, convexHull, hullPerimeter } from './meshSection.js';

export const TARGETS = ['muscle_high', 'muscle_low', 'weight_high', 'weight_low', 'torso_deep', 'shoulder_wide'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

/** 'low'|'normal'|'high' → −1/0/+1 */
const level = (value, low, high) => (value === high ? 1 : value === low ? -1 : 0);

/** 체형 축 단계 → morph 사전값 q0 = [근육, 체지방, 몸통 두께, 어깨] (−1..1) */
export function axisPrior(shape = {}) {
  return [
    level(shape.muscleMass, 'low', 'muscular'),
    level(shape.bodyFat, 'lean', 'chubby'),
    level(shape.torsoDepth, 'thin', 'thick'),
    level(shape.shoulderFrame, 'narrow', 'wide'),
  ];
}

/**
 * q → morph target 가중치.
 * 근육: 적음 → muscle_low, 근육질 → muscle_high / 체지방: 마름 → weight_low, 통통 → weight_high
 * 몸통 두께: torso_deep(얇음은 음수) / 어깨 골격: shoulder_wide(좁음은 음수)
 */
export function morphWeights(q) {
  const [m, w, d, s] = q;
  return {
    muscle_high: Math.max(0, m),
    muscle_low: Math.max(0, -m),
    weight_high: Math.max(0, w),
    weight_low: Math.max(0, -w),
    torso_deep: d,
    shoulder_wide: s,
  };
}

// ───────── 모델 준비 ─────────

/** readMannequinGlb 결과 → 계산용 모델(삼각형 분류, 팔 고리 등) */
export function prepareModel(raw) {
  const n = raw.base.length / 3;
  const tri = raw.indices;
  const torso = [], armR = [], armL = [];
  for (let t = 0; t < tri.length; t += 3) {
    const s = [raw.seg[tri[t]], raw.seg[tri[t + 1]], raw.seg[tri[t + 2]]];
    const r = s.filter((v) => v === 1).length, l = s.filter((v) => v === 2).length;
    const dst = r >= 2 ? armR : l >= 2 ? armL : torso;
    dst.push(tri[t], tri[t + 1], tri[t + 2]);
  }
  const lm = raw.extras.landmarks;
  const arms = raw.extras.arms;
  const ringsOf = (side) => arms[side].rings.map((r) => ({ d: r.d, v: Int32Array.from(r.v) }));
  // 이웃 정점(CSR) + 어깨·겨드랑이 이음매 가중치(팔/몸 경계에서 모서리 몇 칸까지)
  const nbSets = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2];
    nbSets[a].add(b); nbSets[a].add(c); nbSets[b].add(a); nbSets[b].add(c); nbSets[c].add(a); nbSets[c].add(b);
  }
  const nbStart = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) nbStart[i + 1] = nbStart[i] + nbSets[i].size;
  const nbList = new Int32Array(nbStart[n]);
  for (let i = 0; i < n; i++) nbList.set([...nbSets[i]], nbStart[i]);
  const hops = new Int32Array(n).fill(99);
  let front = [];
  for (let i = 0; i < n; i++) {
    for (let k = nbStart[i]; k < nbStart[i + 1]; k++) if ((raw.seg[nbList[k]] > 0) !== (raw.seg[i] > 0)) { hops[i] = 0; front.push(i); break; }
  }
  for (let h = 1; h <= 6; h++) {
    const next = [];
    for (const i of front) for (let k = nbStart[i]; k < nbStart[i + 1]; k++) {
      const j = nbList[k];
      if (hops[j] > h) { hops[j] = h; next.push(j); }
    }
    front = next;
  }
  const junction = Float32Array.from(hops, (h) => (h > 6 ? 0 : 1 - smoothstep(2, 6.5, h)));
  // torso_deep이 높이별로 등 표면을 뒤로 민 양(cm, 1cm 칸). 이만큼 몸통을 앞으로 옮기면 척추는 그대로, 늘어난 두께는 가슴·배 앞으로
  const base = raw.base;
  const NBIN = 260, minZ = new Float32Array(NBIN).fill(Infinity);
  for (let i = 0; i < n; i++) {
    if (raw.seg[i]) continue;
    const b = Math.floor(base[i * 3 + 1]);
    if (b >= 0 && b < NBIN) minZ[b] = Math.min(minZ[b], base[i * 3 + 2]);
  }
  const backDzOf = (T) => {
    const backDz = new Float32Array(NBIN), cnt = new Float32Array(NBIN);
    for (let i = 0; i < n; i++) {
      if (raw.seg[i]) continue;
      const b = Math.floor(base[i * 3 + 1]);
      if (b < 0 || b >= NBIN || base[i * 3 + 2] > minZ[b] + 2) continue;
      backDz[b] += T[i * 3 + 2];
      cnt[b]++;
    }
    for (let b = 0; b < NBIN; b++) backDz[b] = cnt[b] ? backDz[b] / cnt[b] : 0;
    return backDz;
  };
  return {
    deepBackDz: backDzOf(raw.targets.torso_deep),
    fatBackDz: backDzOf(raw.targets.weight_high),
    nbStart,
    nbList,
    junction,
    n,
    gender: raw.extras.gender,
    base: raw.base,
    targets: raw.targets,
    indices: tri instanceof Uint32Array ? tri : Uint32Array.from(tri),
    seg: raw.seg,
    armW: raw.armW,
    torsoTris: Uint32Array.from(torso),
    armTris: { 1: Uint32Array.from(armR), 2: Uint32Array.from(armL) },
    lm,
    rings: { right: ringsOf('right'), left: ringsOf('left') },
    wristD: arms.right.wristD,
  };
}

// ───────── 기준점·측정 ─────────

const Y = (P, i) => P[i * 3 + 1];

function centroid(P, verts) {
  const c = [0, 0, 0];
  for (const i of verts) for (let k = 0; k < 3; k++) c[k] += P[i * 3 + k];
  return c.map((v) => v / verts.length);
}

/** 기준점 높이(cm) */
export function landmarks(model, P) {
  const { lm } = model;
  let top = -Infinity, bottom = Infinity;
  for (let i = 1; i < P.length; i += 3) {
    if (P[i] > top) top = P[i];
    if (P[i] < bottom) bottom = P[i];
  }
  return {
    top,
    bottom,
    H: top,
    neckBase: Y(P, lm.c7),
    chin: Y(P, lm.chin),
    chest: (Y(P, lm.nippleR) + Y(P, lm.nippleL)) / 2,
    belly: Y(P, lm.navel),
    waist: Y(P, lm.waist),
    waistGirth: Y(P, lm.waistGirth),
    armpit: Y(P, lm.armpitR),
    crotch: Y(P, lm.crotch),
  };
}

/**
 * 어깨 끝점(SP): 어깨를 덮는 삼각근 바깥 끝. 어깨너비 = 좌우 SP 사이 직선 거리(정면에서 본 어깨 폭).
 * 티셔츠 어깨 솔기가 오는 자리라 상품 실측 어깨너비와 같은 기준으로 비교됨.
 * x: 겨드랑이 높이 위아래 띠에서 팔·몸통 통틀어 가장 바깥, y: 그 안쪽(x의 80%)에서 어깨 윗선 높이
 */
export function shoulderPoint(model, P, L) {
  const lo = L.armpit - 0.02 * L.H, hi = L.armpit + 0.05 * L.H;
  let maxX = 0, zAt = 0;
  for (let i = 0; i < model.n; i++) {
    const y = P[i * 3 + 1], x = P[i * 3];
    // 삼각근까지만(팔 가중치가 큰 위팔 정점은 제외: 팔을 벌려도 어깨너비가 변하지 않게)
    if (y < lo || y > hi || x <= 0 || model.armW[i] > 0.35) continue;
    if (x > maxX) { maxX = x; zAt = P[i * 3 + 2]; }
  }
  const xs = 0.8 * maxX;
  let topY = -Infinity;
  for (let i = 0; i < model.n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1];
    if (Math.abs(x - xs) < 0.8 && y < L.chin && y > topY) topY = y;
  }
  const neck = section(P, model.torsoTris, L.neckBase + 2);
  return { x: maxX, y: topY, z: zAt, neckHalf: neck ? neck.half : 6, neckZc: neck ? neck.zc : 0, neckCirc: neck ? neck.perimeter : 36 };
}

/** 고리 정점들을 방향 u에 수직인 면에 투영한 볼록 껍질 둘레(줄자) */
function ringGirth(P, verts, c, dir) {
  const ul = Math.hypot(...dir) || 1;
  const u = dir.map((v) => v / ul);
  const ref = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
  const a = [u[1] * ref[2] - u[2] * ref[1], u[2] * ref[0] - u[0] * ref[2], u[0] * ref[1] - u[1] * ref[0]];
  const al = Math.hypot(...a);
  a[0] /= al; a[1] /= al; a[2] /= al;
  const b = [u[1] * a[2] - u[2] * a[1], u[2] * a[0] - u[0] * a[2], u[0] * a[1] - u[1] * a[0]];
  const pts = [];
  for (const i of verts) {
    const q = [P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]];
    pts.push(q[0] * a[0] + q[1] * a[1] + q[2] * a[2], q[0] * b[0] + q[1] * b[1] + q[2] * b[2]);
  }
  return hullPerimeter(convexHull(pts));
}

/**
 * 팔 중심선(오른쪽): 어깨 관절 J → 팔 고리 중심들(손목 아래 몇 cm까지). 고리마다 축에서 표면까지 최대 거리.
 */
export function armAxis(model, P, sp, armR) {
  const rings = model.rings.right.filter((r) => r.d <= model.wristD + 4);
  const pts = rings.map((r) => ({ d: r.d, c: centroid(P, r.v), v: r.v }));
  // 고리 중심이 들쭉날쭉하므로(팔꿈치 근처 고리가 비스듬함) 1-2-1로 두 번 고름
  for (let pass = 0; pass < 2; pass++) {
    const c0 = pts.map((q) => q.c);
    for (let k = 1; k < pts.length - 1; k++) pts[k].c = c0[k].map((v, j) => (c0[k - 1][j] + 2 * v + c0[k + 1][j]) / 4);
  }
  const J = [(pts[0].c[0] + sp.x - armR * 0.75) / 2, sp.y - armR * 0.75, pts[0].c[2]];
  const axis = [{ p: J, r: armR }];
  for (let k = 0; k < pts.length; k++) {
    const prev = k ? pts[k - 1].c : J, next = pts[Math.min(pts.length - 1, k + 1)].c;
    // 반지름: 수직면 줄자 둘레 / 2π(평균)와, 축에서 표면까지 거리의 90% 분위수(타원 팔의 긴 쪽) 중 큰 값.
    // 최댓값을 쓰지 않는 건 팔꿈치 근처 고리가 비스듬해 튀는 정점이 있어서
    const dir = [next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]];
    const dl = Math.hypot(...dir) || 1;
    const u = dir.map((v) => v / dl);
    const ds = [];
    for (const i of pts[k].v) {
      const q = [P[i * 3] - pts[k].c[0], P[i * 3 + 1] - pts[k].c[1], P[i * 3 + 2] - pts[k].c[2]];
      const along = q[0] * u[0] + q[1] * u[1] + q[2] * u[2];
      ds.push(Math.sqrt(Math.max(0, q[0] ** 2 + q[1] ** 2 + q[2] ** 2 - along * along)));
    }
    ds.sort((x, y) => x - y);
    const p90 = ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.9))];
    const r = Math.max((ringGirth(P, pts[k].v, pts[k].c, dir) / (2 * Math.PI)) * 1.04, p90);
    axis.push({ p: pts[k].c, r, d: pts[k].d, wrist: Math.abs(pts[k].d - model.wristD) < 1.3 });
  }
  // 누적 길이
  let t = 0;
  axis[0].t = 0;
  for (let k = 1; k < axis.length; k++) {
    const a = axis[k - 1].p, b = axis[k].p;
    t += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    axis[k].t = t;
  }
  const wristIdx = axis.findIndex((a) => a.wrist);
  const wristT = axis[wristIdx >= 0 ? wristIdx : axis.length - 1].t;
  return { axis, J, wristT, wrist: axis[wristIdx >= 0 ? wristIdx : axis.length - 1].p };
}

/**
 * 위팔 둘레(가장 두꺼운 곳): 팔 고리(겨드랑이 아래 위팔 부분)를 팔 방향에 수직인 면에 투영해
 * 볼록 껍질 둘레(줄자)의 최대
 */
function upperArmCirc(model, P) {
  const rings = model.rings.right;
  const armpitY = Y(P, model.lm.armpitR);
  const upto = model.wristD * 0.42;
  let best = 0;
  for (let k = 1; k < rings.length - 1 && rings[k].d <= upto; k++) {
    const c0 = centroid(P, rings[k - 1].v), c1 = centroid(P, rings[k + 1].v), c = centroid(P, rings[k].v);
    // 겨드랑이 위 고리는 삼각근·겨드랑이 살이 섞여 비스듬함 → 제외
    let topY = -Infinity;
    for (const i of rings[k].v) topY = Math.max(topY, P[i * 3 + 1]);
    if (topY > armpitY - 0.5) continue;
    const u = [c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]];
    const ul = Math.hypot(...u) || 1;
    u[0] /= ul; u[1] /= ul; u[2] /= ul;
    // 수직면의 두 축
    const ref = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    const a = [u[1] * ref[2] - u[2] * ref[1], u[2] * ref[0] - u[0] * ref[2], u[0] * ref[1] - u[1] * ref[0]];
    const al = Math.hypot(...a);
    a[0] /= al; a[1] /= al; a[2] /= al;
    const b = [u[1] * a[2] - u[2] * a[1], u[2] * a[0] - u[0] * a[2], u[0] * a[1] - u[1] * a[0]];
    const pts = [];
    for (const i of rings[k].v) {
      const q = [P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]];
      pts.push(q[0] * a[0] + q[1] * a[1] + q[2] * a[2], q[0] * b[0] + q[1] * b[1] + q[2] * b[2]);
    }
    best = Math.max(best, hullPerimeter(convexHull(pts)));
  }
  return best;
}

/** 엉덩이 높이 구간(가랑이 ~ 허리): 아래쪽 끝은 두 허벅지가 붙어 볼록 껍질이 커지므로 제외 */
const HIP_BAND = [0.25, 0.8];
/** 허벅지 둘레 높이: 가랑이 바로 아래(키 비율) */
const THIGH_DROP = 0.025;

/**
 * 엉덩이둘레(엉덩이 높이 구간의 가장 큰 수평 둘레)와 허벅지둘레(가랑이 바로 아래 오른쪽 다리 둘레).
 * 둘 다 볼록 껍질 둘레(줄자).
 */
export function lowerGirths(model, P, L) {
  let hipCirc = 0, hipY = L.crotch;
  const y0 = L.crotch + HIP_BAND[0] * (L.waistGirth - L.crotch), y1 = L.crotch + HIP_BAND[1] * (L.waistGirth - L.crotch);
  for (let y = y0; y <= y1; y += 0.5) {
    const s = section(P, model.torsoTris, y);
    if (s && s.perimeter > hipCirc) { hipCirc = s.perimeter; hipY = y; }
  }
  const thighY = L.crotch - THIGH_DROP * L.H;
  const thighCirc = hullPerimeter(convexHull(slicePoints(P, model.torsoTris, thighY, (x) => x > 0.2)));
  return { hipCirc, hipY, thighCirc, thighY };
}

/** 만들어진 몸을 실제로 잼(치수 표 항목과 같은 정의) */
export function measureBody(model, P) {
  const L = landmarks(model, P);
  const chest = section(P, model.torsoTris, L.chest);
  const belly = section(P, model.torsoTris, L.belly);
  const waist = section(P, model.torsoTris, L.waistGirth);
  const sp = shoulderPoint(model, P, L);
  const armCirc = upperArmCirc(model, P);
  const armR = armCirc / (2 * Math.PI);
  const ax = armAxis(model, P, sp, armR);
  const t0 = armR * 0.75;
  const low = lowerGirths(model, P, L);
  return {
    L: { ...L, shoulder: sp.y },
    sp,
    armCirc,
    armR,
    arm: ax,
    m: {
      shoulderWidth: 2 * sp.x,
      chestCirc: chest.perimeter,
      waistCirc: waist.perimeter,
      chestDepth: chest.depth,
      bellyDepth: belly.depth,
      armCirc,
      armLength: t0 + ax.wristT,
      torsoLength: L.neckBase - L.waist,
      headRatio: (L.top - L.chin) / L.H,
      hipCirc: low.hipCirc,
      thighCirc: low.thighCirc,
    },
    hipY: low.hipY,
    sections: { chest, belly, waist },
  };
}

// ───────── 변형 ─────────

/** ∫g: g(y)=1인 구간 [a, b](양 끝 ±e는 부드럽게)의 누적. 상체 길이 늘리기용 */
function rampIntegral(a, b, e, top) {
  const step = 0.25;
  const n = Math.ceil((top + 20) / step) + 1;
  const S = new Float32Array(n);
  for (let k = 1; k < n; k++) {
    const y = (k - 0.5) * step - 10;
    const g = smoothstep(a - e, a + e, y) * (1 - smoothstep(b - e, b + e, y));
    S[k] = S[k - 1] + g * step;
  }
  return (y) => {
    const u = (y + 10) / step;
    const k = Math.floor(u);
    if (k <= 0) return 0;
    if (k >= n - 1) return S[n - 1];
    return S[k] + (S[k + 1] - S[k]) * (u - k);
  };
}

export const DEFAULT_PARAMS = {
  q: [0, 0, 0, 0],
  corr: { chestX: 0, chestZ: 0, bellyX: 0, bellyZ: 0, shoulder: 0, armR: 0, hip: 0, thigh: 0 },
  abduct: 0, // 라디안
  armScale: 1,
  torsoScale: 1,
  headScale: 1,
  height: null,
};

function smoothJunction(model, P, iterations) {
  const { nbStart, nbList, junction: w, n } = model;
  const tmp = new Float32Array(P.length);
  const step = (lambda) => {
    tmp.set(P);
    for (let i = 0; i < n; i++) {
      if (!w[i]) continue;
      const k0 = nbStart[i], k1 = nbStart[i + 1];
      let sx = 0, sy = 0, sz = 0;
      for (let k = k0; k < k1; k++) { const j = nbList[k] * 3; sx += tmp[j]; sy += tmp[j + 1]; sz += tmp[j + 2]; }
      const m = k1 - k0, f = w[i] * lambda;
      P[i * 3] = tmp[i * 3] + f * (sx / m - tmp[i * 3]);
      P[i * 3 + 1] = tmp[i * 3 + 1] + f * (sy / m - tmp[i * 3 + 1]);
      P[i * 3 + 2] = tmp[i * 3 + 2] + f * (sz / m - tmp[i * 3 + 2]);
    }
  };
  for (let it = 0; it < iterations; it++) { step(0.5); step(-0.53); }
}

/** 파라미터 → 정점 위치(Float32Array) */
export function deform(model, prm) {
  const { base, targets, n, seg, armW } = model;
  const P = new Float32Array(base);
  const w = morphWeights(prm.q);
  for (const name of TARGETS) {
    const k = w[name];
    if (!k) continue;
    const T = targets[name];
    for (let i = 0; i < P.length; i++) P[i] += k * T[i];
  }
  const L = landmarks(model, P);
  const s0 = L.H / 165; // 몸 크기 기준(띠 폭 등)

  // ①-b 몸통 두께는 앞으로: torso_deep이 등을 뒤로 민 만큼 엉덩이 위 ~ 목 아래 몸통(과 팔)을 앞으로 옮김
  //     (흉곽이 발달하면 척추는 그대로 가슴·배가 앞으로 나옴 → 옆모습·앞 기장 들림에 드러남)
  //     체지방(통통)도 배 높이에서는 같은 방식(뱃살은 앞으로)
  if (w.torso_deep || w.weight_high) {
    const band = (y) => smoothstep(L.crotch, L.waist, y) * (1 - smoothstep(L.armpit, L.neckBase, y));
    const fatBand = (y) => smoothstep(L.crotch, L.belly, y) * (1 - smoothstep(L.waistGirth, L.chest, y));
    const shiftAt = (y) => {
      const b = clamp(Math.floor(y), 0, model.deepBackDz.length - 1);
      return -w.torso_deep * model.deepBackDz[b] * band(y) - w.weight_high * model.fatBackDz[b] * fatBand(y);
    };
    const armShiftZ = shiftAt(L.armpit - 2);
    for (let i = 0; i < n; i++) {
      const wa = seg[i] ? armW[i] : 0;
      P[i * 3 + 2] += (1 - wa) * shiftAt(P[i * 3 + 1]) + wa * armShiftZ;
    }
  }
  const lm = model.lm;

  // ② 치수 맞춤 보정: 가슴·허리 높이 띠의 가로(x)/앞뒤(z) 배율, 어깨 넓힘(어깨 모서리만 바깥으로 + 팔 이동), 팔 굵기
  const c = prm.corr;
  if (c.chestX || c.chestZ || c.bellyX || c.bellyZ || c.shoulder) {
    const sigma = 7.5 * s0;
    const bump = (y, y0) => Math.exp(-(((y - y0) / sigma) ** 2));
    const fx = (y) => c.chestX * bump(y, L.chest) + c.bellyX * bump(y, L.waistGirth);
    const fz = (y) => c.chestZ * bump(y, L.chest) + c.bellyZ * bump(y, L.belly);
    const cs = section(P, model.torsoTris, L.chest), bs = section(P, model.torsoTris, L.belly);
    const zc = (y) => {
      const t = clamp((y - L.belly) / (L.chest - L.belly || 1), 0, 1);
      return bs.zc + (cs.zc - bs.zc) * t;
    };
    // 어깨 넓힘: 어깨 둘레(쇄골·삼각근·겨드랑이 옆)를 하나의 부드러운 장(field)으로 바깥으로 옮김.
    // 목 옆 → 어깨 끝으로 갈수록, 겨드랑이 아래로 내려가며 가슴선(젖꼭지) 위에서 사라짐(가슴둘레는 그대로). 팔은 통째로 같이 옮김
    const S = c.shoulder || 0;
    const sp = S ? shoulderPoint(model, P, L) : null;
    const shoulderField = (ax, y) =>
      sp ? smoothstep(sp.neckHalf + 0.5, sp.x * 0.95, ax) * smoothstep(Math.max(L.chest + 1, L.armpit - 0.1 * L.H), L.armpit + 0.02 * L.H, y) * (1 - smoothstep(L.neckBase - 1, L.neckBase + 3 * s0, y)) : 0;
    // 팔은 어깨(겨드랑이 위)가 옮겨진 만큼 통째로
    const ya = L.armpit + 4 * s0;
    const xa = Math.abs(P[lm.armpitR * 3]) + 3 * s0;
    const armShift = xa * fx(ya);
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      const wa = seg[i] ? armW[i] : 0;
      const sx = Math.sign(x);
      const f = shoulderField(Math.abs(x), y);
      const dS = S * (seg[i] ? Math.max(wa, f) : f);
      const dxT = x * fx(y);
      const dzT = (z - zc(y)) * fz(y);
      P[i * 3] = x + (1 - wa) * dxT + wa * sx * armShift + sx * dS;
      P[i * 3 + 2] = z + (1 - wa) * dzT;
    }
  }
  if (c.armR) {
    // 팔 굵기: 팔 중심선에서 바깥으로 배율(손은 그대로, 손목 쪽으로 점점 줄어듦)
    const pts = model.rings.right.map((r) => centroid(P, r.v).map((v, k) => (k === 0 ? Math.abs(v) : v)));
    const ds = model.rings.right.map((r) => r.d);
    for (let i = 0; i < n; i++) {
      if (!seg[i] || !armW[i]) continue;
      const sx = P[i * 3] < 0 ? -1 : 1;
      const p = [P[i * 3] * sx, P[i * 3 + 1], P[i * 3 + 2]];
      let best = Infinity, bc = null, bd = 0;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
        const t = clamp(((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2, 0, 1);
        const q = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
        const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
        if (d < best) { best = d; bc = q; bd = ds[k] + (ds[k + 1] - ds[k]) * t; }
      }
      const f = c.armR * armW[i] * smoothstep(model.wristD + 1, model.wristD - 6, bd);
      P[i * 3] = (bc[0] + (p[0] - bc[0]) * (1 + f)) * sx;
      P[i * 3 + 1] = bc[1] + (p[1] - bc[1]) * (1 + f);
      P[i * 3 + 2] = bc[2] + (p[2] - bc[2]) * (1 + f);
    }
  }

  // ②-b 하체: 엉덩이(골반 둘레, 몸통 중심축 기준 가로·앞뒤 배율)와 허벅지(다리 중심축 기준 반지름 배율).
  //      허벅지 축(얇음/보통/두꺼움)·엉덩이둘레·허벅지둘레가 3D 다리 모양에 보이게. 팔(손)은 움직이지 않음
  if (c.hip || c.thigh) deformLower(model, P, L, c.hip || 0, c.thigh || 0);

  // ③ 팔 벌림 + ④ 팔 길이: 어깨 관절(팔 첫 고리 중심 위)을 중심으로, 팔 가중치만큼
  if (prm.abduct || prm.armScale !== 1) {
    const top = centroid(P, model.rings.right[0].v);
    const J = [Math.abs(top[0]), top[1] + 3 * s0, top[2]];
    const wr = centroid(P, model.rings.right.find((r) => Math.abs(r.d - model.wristD) < 1.3)?.v ?? model.rings.right.at(-1).v);
    const ca = Math.cos(prm.abduct), sa = Math.sin(prm.abduct);
    // 벌린 뒤 팔 방향
    const wx = J[0] + (Math.abs(wr[0]) - J[0]) * ca - (wr[1] - J[1]) * sa;
    const wy = J[1] + (Math.abs(wr[0]) - J[0]) * sa + (wr[1] - J[1]) * ca;
    const ul = Math.hypot(wx - J[0], wy - J[1], wr[2] - J[2]) || 1;
    const u = [(wx - J[0]) / ul, (wy - J[1]) / ul, (wr[2] - J[2]) / ul];
    for (let i = 0; i < n; i++) {
      if (!seg[i]) continue;
      const wa = armW[i];
      if (!wa) continue;
      const sx = P[i * 3] < 0 ? -1 : 1;
      let x = P[i * 3] * sx, y = P[i * 3 + 1], z = P[i * 3 + 2];
      const a = prm.abduct * wa;
      if (a) {
        const dx = x - J[0], dy = y - J[1];
        x = J[0] + dx * Math.cos(a) - dy * Math.sin(a);
        y = J[1] + dx * Math.sin(a) + dy * Math.cos(a);
      }
      if (prm.armScale !== 1) {
        const along = (x - J[0]) * u[0] + (y - J[1]) * u[1] + (z - J[2]) * u[2];
        if (along > 0) {
          const k = (prm.armScale - 1) * wa * along;
          x += k * u[0]; y += k * u[1]; z += k * u[2];
        }
      }
      P[i * 3] = x * sx; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
    }
  }

  // ⑤ 상체 길이: 허리선 ~ 목뒤점 사이만 세로로 늘림(위쪽은 그만큼 올라감). 팔은 겨드랑이 높이 기준으로 통째로
  if (prm.torsoScale !== 1) {
    const S = rampIntegral(L.waist, L.neckBase, 3 * s0, L.top);
    const k = prm.torsoScale - 1;
    const armDy = k * S(L.armpit + 3 * s0);
    for (let i = 0; i < n; i++) {
      const y = P[i * 3 + 1];
      const wa = seg[i] ? armW[i] : 0;
      P[i * 3 + 1] = y + (1 - wa) * k * S(y) + wa * armDy;
    }
  }

  // ⑥ 머리 크기: 목(목뒤점 ~ 턱) 사이에서 점점, 턱 위는 전부. 중심은 목 가운데
  if (prm.headScale !== 1) {
    const L2 = landmarks(model, P);
    const yp = L2.neckBase + 0.4 * (L2.chin - L2.neckBase);
    const neck = section(P, model.torsoTris, yp);
    const zp = neck ? neck.zc : 0;
    const k = prm.headScale - 1;
    for (let i = 0; i < n; i++) {
      if (seg[i]) continue;
      const y = P[i * 3 + 1];
      const h = smoothstep(L2.neckBase + 0.5 * s0, L2.chin + 1 * s0, y);
      if (!h) continue;
      const f = k * h;
      P[i * 3] += P[i * 3] * f;
      P[i * 3 + 1] += (y - yp) * f;
      P[i * 3 + 2] += (P[i * 3 + 2] - zp) * f;
    }
  }

  // 어깨·겨드랑이 이음매 다듬기: 팔을 내린 원본 자세에서 삼각근이 가슴에 눌려 접힌 피부가 어깨를 넓히거나
  // 팔을 벌리면 드러나므로, 이음매 근처만 Taubin 스무딩(부피를 덜 줄이는 라플라시안)
  // 팔을 내리면 겨드랑이 쪽 피부가 몰리므로 내림 각도 벌림과 같이 스무딩 횟수에 반영
  if (c.shoulder || prm.abduct) smoothJunction(model, P, 6 + Math.min(10, Math.round(Math.abs(c.shoulder || 0) * 2 + Math.abs(prm.abduct) * 30)));

  // ⑦ 키: 전체 비율 그대로 배율(발바닥 y≈0 기준)
  if (prm.height) {
    let top = -Infinity;
    for (let i = 1; i < P.length; i += 3) if (P[i] > top) top = P[i];
    const s = prm.height / top;
    for (let i = 0; i < P.length; i++) P[i] *= s;
  }
  return P;
}

/**
 * 엉덩이·허벅지 반지름 배율. P를 바로 고침.
 *  - 엉덩이: 엉덩이 높이(가랑이~허리 45%)를 중심으로 위로 0.045H, 아래로 0.07H에 걸쳐(허벅지 바깥 위쪽까지) 가로 x, 앞뒤 z(0.8배) 배율
 *  - 허벅지: 높이 1cm 칸마다 오른쪽 다리 단면 중심을 구해, 그 중심에서 바깥으로 배율. 무릎에서 0, 가랑이 위에서 0
 *    가운데선(x≈0) 근처는 움직이지 않고, 안쪽 허벅지가 가운데선을 넘지 않게 막음
 */
export function deformLower(model, P, L, hip, thigh) {
  const { n, seg } = model;
  const H = L.H;
  const hipY = L.crotch + 0.45 * (L.waistGirth - L.crotch);
  const hipSec = section(P, model.torsoTris, hipY);
  const zc = hipSec ? hipSec.zc : 0;
  // 위쪽은 배꼽·허리둘레 높이 전에 끝남(배 두께·허리둘레 맞춤과 겹치지 않게)
  const hipTop = Math.min(L.belly, L.waistGirth) - 1;
  const hipField = (y) => Math.exp(-(((y - hipY) / ((y >= hipY ? 0.045 : 0.07) * H)) ** 2)) * (1 - smoothstep(Math.min(hipY + 1, hipTop - 1), hipTop, y));
  const kneeY = L.bottom + 0.28 * H;
  const thighField = (y) => smoothstep(kneeY, kneeY + 0.07 * H, y) * (1 - smoothstep(L.crotch - 0.005 * H, L.crotch + 0.03 * H, y));
  // 오른쪽 다리 단면 중심(1cm 칸, 가로·앞뒤 범위의 가운데)
  const yTop = L.crotch + 0.03 * H;
  const nb = Math.ceil(yTop - L.bottom) + 2;
  const lo = Array.from({ length: nb }, () => [Infinity, Infinity]);
  const hi = Array.from({ length: nb }, () => [-Infinity, -Infinity]);
  const bin = (y) => clamp(Math.floor(y - L.bottom), 0, nb - 1);
  if (thigh) {
    for (let i = 0; i < n; i++) {
      if (seg[i]) continue;
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (x < 0.5 || y > yTop) continue;
      const b = bin(y);
      lo[b][0] = Math.min(lo[b][0], x); lo[b][1] = Math.min(lo[b][1], z);
      hi[b][0] = Math.max(hi[b][0], x); hi[b][1] = Math.max(hi[b][1], z);
    }
    // 빈 칸은 이웃으로
    for (let b = 1; b < nb; b++) if (lo[b][0] === Infinity) { lo[b] = lo[b - 1]; hi[b] = hi[b - 1]; }
    for (let b = nb - 2; b >= 0; b--) if (lo[b][0] === Infinity) { lo[b] = lo[b + 1]; hi[b] = hi[b + 1]; }
  }
  for (let i = 0; i < n; i++) {
    if (seg[i]) continue;
    let x = P[i * 3];
    const y = P[i * 3 + 1];
    let z = P[i * 3 + 2];
    const sx = x < 0 ? -1 : 1;
    let ax = Math.abs(x);
    if (thigh && y < yTop) {
      const f = thigh * thighField(y) * smoothstep(0.3, 3, ax);
      if (f) {
        const b = bin(y);
        const cx = (lo[b][0] + hi[b][0]) / 2, cz = (lo[b][1] + hi[b][1]) / 2;
        const nx = cx + (ax - cx) * (1 + f);
        ax = Math.max(nx, Math.min(ax, 0.4));
        z = cz + (z - cz) * (1 + f);
      }
    }
    if (hip) {
      const f = hip * hipField(y);
      ax *= 1 + f;
      z = zc + (z - zc) * (1 + 0.8 * f);
    }
    x = ax * sx;
    P[i * 3] = x;
    P[i * 3 + 2] = z;
  }
}

// ───────── 팔과 몸통 사이 간격 ─────────

/**
 * 팔(손목 위)과 몸통 사이 간격 검사. 높이마다 필요한 간격은 겨드랑이 바로 아래(팔이 몸에 기대는 곳)에서 −2.5cm(겹침 허용),
 * 아래로 갈수록 need까지. @returns 필요한 추가 벌림 각(라디안, 0 이상)과 가장 좁은 곳
 */
export function armGap(model, P, L, wristY = -Infinity, need = ARM_GAP, { legacy = false } = {}) {
  if (!legacy) return armGapBelowFold(model, P, L, need);
  let worst = { extra: 0, gap: Infinity, y: null };
  const y0 = Math.max(L.crotch - 0.03 * L.H, wristY + 2), y1 = L.armpit - 0.03 * L.H;
  for (let y = y1; y >= y0; y -= 1.5) {
    const ap = slicePoints(P, model.armTris[1], y);
    if (ap.length < 6) continue;
    let minX = Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < ap.length; k += 2) { minX = Math.min(minX, ap[k]); z0 = Math.min(z0, ap[k + 1]); z1 = Math.max(z1, ap[k + 1]); }
    const tp = slicePoints(P, model.torsoTris, y, (x, z) => x > 0 && z > z0 - 1 && z < z1 + 1);
    let maxX = 0;
    for (let k = 0; k < tp.length; k += 2) maxX = Math.max(maxX, tp[k]);
    const gap = minX - maxX;
    // 겨드랑이 바로 아래는 살이 맞닿아 조금 겹쳐도 됨(−2.5cm), 아래로 갈수록 need만큼 떨어져야 함
    const r = smoothstep(L.armpit - 0.05 * L.H, L.armpit - 0.15 * L.H, y);
    const want = -2.5 * (1 - r) + need * r;
    const drop = Math.max(5, L.armpit + 0.04 * L.H - y);
    const extra = (want - gap) / drop;
    if (extra > worst.extra) worst = { extra, gap, y };
  }
  return worst;
}

/** 오른팔(손 포함) 가장 낮은 점 높이 = 손끝 */
function armTipY(model, P) {
  const T = model.armTris[1];
  let minY = Infinity;
  for (let t = 0; t < T.length; t++) minY = Math.min(minY, P[T[t] * 3 + 1]);
  return minY;
}

/**
 * 팔과 몸 사이 간격(겨드랑이 접힘 아래부터 손끝까지).
 * MakeHuman 자세는 겨드랑이 바로 아래에서 위팔 안쪽 살이 몸통에 3~8cm 겹쳐 있음(살이 맞닿아 접힌 곳).
 * 이 접힘은 어깨 관절을 돌려도 거의 그대로라 판정에서 빼고, 그 아래를 봄:
 *  - 위팔(겨드랑이 −7%H ~ 팔꿈치): 겹치면 안 됨(0cm, 살짝 닿는 정도는 허용)
 *  - 팔꿈치 아래·손: need(cm)만큼 떨어져야 함(손은 엉덩이·허벅지와)
 * @returns 필요한 추가 벌림 각(라디안, 0 이상)과 가장 좁은 곳
 */
export function armGapBelowFold(model, P, L, need = ARM_GAP) {
  let worst = { extra: 0, gap: Infinity, y: null };
  const y1 = L.armpit - 0.07 * L.H;
  const elbowY = L.armpit - 0.15 * L.H;
  const tipY = armTipY(model, P);
  const pivotY = L.armpit + 0.04 * L.H;
  for (let y = y1; y >= tipY + 1; y -= 1.5) {
    const ap = slicePoints(P, model.armTris[1], y);
    if (ap.length < 6) continue;
    let minX = Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < ap.length; k += 2) { minX = Math.min(minX, ap[k]); z0 = Math.min(z0, ap[k + 1]); z1 = Math.max(z1, ap[k + 1]); }
    const tp = slicePoints(P, model.torsoTris, y, (x, z) => x > 0 && z > z0 - 1 && z < z1 + 1);
    let maxX = -Infinity;
    for (let k = 0; k < tp.length; k += 2) maxX = Math.max(maxX, tp[k]);
    if (maxX === -Infinity) continue;
    const gap = minX - maxX;
    const want = need * smoothstep(y1, elbowY, y);
    const extra = (want - gap) / Math.max(5, pivotY - y);
    if (extra > worst.extra) worst = { ...worst, extra, y };
    // 판정 기준(want) 대비 가장 빠듯한 곳의 간격
    if (gap - want < (worst.margin ?? Infinity)) Object.assign(worst, { gap, margin: gap - want, at: y });
    // 더 내려도 되는 각(라디안): 높이마다 (남는 간격 − 0.3cm) / 회전 반경 중 가장 작은 값
    const slack = (gap - want - 0.3) / Math.max(5, pivotY - y);
    worst.slack = Math.min(worst.slack ?? Infinity, slack);
  }
  if (!Number.isFinite(worst.slack)) worst.slack = 0;
  return worst;
}

// ───────── 치수 맞춤 ─────────

// 어깨너비·팔둘레는 morph로 대략만(나머지는 어깨 넓힘·팔 굵기 보정이 맞춤) → 가슴·허리 모양이 어깨 때문에 무리하게 바뀌지 않게
const SIGMA = { chestCirc: 1.0, waistCirc: 1.0, chestDepth: 0.5, bellyDepth: 0.5, shoulderWidth: 2.5, armCirc: 2.0 };
const PRIOR_SIGMA = 0.55;
const Q_BOUNDS = [[-1.3, 1.3], [-1.3, 1.4], [-1.5, 1.5], [-1.5, 1.5]];
/**
 * 팔 길이는 치수 표 쪽으로 이만큼만 늘이고 줄임(MakeHuman 자세는 팔꿈치가 굽어 있어 많이 늘이면 어색함).
 * 남는 차이는 옷을 그릴 때 소매 길이를 팔 길이 비율로 옮겨서 맞춤(meshPlan.armLength).
 */
export const ARM_SCALE = [0.94, 1.08];
/** 팔 벌림 최대(약 10°): 그 이상은 A자 자세처럼 보임 */
export const MAX_ABDUCT = 0.17;
/**
 * 팔 내림 각(도). MakeHuman 원본은 팔이 몸에서 꽤 벌어진 A자 자세라, 어깨 관절을 중심으로 이만큼 몸 쪽으로 내림.
 * 몸이 두꺼워 팔과 몸통 사이 간격(ARM_GAP)이 모자라면 맞춤 단계에서 필요한 만큼만 덜 내림(겹침 방지).
 */
export const ARM_DOWN_DEG = 6;
/** 팔과 몸통 사이 최소 간격(cm, 키 170 기준) */
export const ARM_GAP = 2.2;

function residuals(meas, target, q, q0) {
  const r = [];
  for (const k of Object.keys(SIGMA)) r.push((meas[k] - target[k]) / SIGMA[k]);
  for (let j = 0; j < 4; j++) r.push((q[j] - q0[j]) / PRIOR_SIGMA);
  return r;
}

/** 4×4(이하) 연립방정식 */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * 치수 표(body) + 키 + 체형 축 → 마네킹 정점과 실제로 잰 치수.
 * @returns {{ positions, params, measured, target, residual, L, sp, arm, armR }}
 */
export function fitMannequin(model, body, height, shape = {}, opts = {}) {
  const armDown = ((opts.armDownDeg ?? ARM_DOWN_DEG) * Math.PI) / 180;
  const target = {
    chestCirc: body.chestCirc,
    waistCirc: body.waistCirc,
    chestDepth: body.chestDepth,
    bellyDepth: body.bellyDepth,
    shoulderWidth: body.shoulderWidth,
    armCirc: body.armCirc,
  };
  const q0 = axisPrior(shape);
  // 팔은 처음부터 내린 자세로 맞춤(어깨 넓힘·팔 굵기가 내린 팔 기준으로 잡히게)
  const prm = { ...DEFAULT_PARAMS, corr: { ...DEFAULT_PARAMS.corr }, q: [...q0], height, abduct: -armDown };
  const run = (p) => measureBody(model, deform(model, p));

  // 1) 세로 비율(상체 길이·머리·팔 길이) 먼저 대략
  for (let it = 0; it < 2; it++) {
    const { m } = run(prm);
    prm.torsoScale *= clamp(body.torsoLength / m.torsoLength, 0.8, 1.25);
    prm.headScale *= clamp(body.headRatio / m.headRatio, 0.8, 1.25);
    prm.armScale = clamp(prm.armScale * (body.armLength / m.armLength), ARM_SCALE[0], ARM_SCALE[1]);
  }

  // 2) morph 가중치: Levenberg–Marquardt(수치 미분), 사전값 = 체형 축 단계
  let cur = run(prm).m;
  let r = residuals(cur, target, prm.q, q0);
  let cost = r.reduce((s, v) => s + v * v, 0);
  let mu = 0.3;
  for (let it = 0; it < 8; it++) {
    const h = 0.05;
    const J = [];
    for (let j = 0; j < 4; j++) {
      const q = [...prm.q];
      q[j] += q[j] + h > Q_BOUNDS[j][1] ? -h : h;
      const step = q[j] - prm.q[j];
      const rj = residuals(run({ ...prm, q }).m, target, q, q0);
      J.push(rj.map((v, k) => (v - r[k]) / step));
    }
    const JTJ = [0, 1, 2, 3].map((a) => [0, 1, 2, 3].map((b) => J[a].reduce((s, v, k) => s + v * J[b][k], 0) + (a === b ? mu : 0)));
    const JTr = [0, 1, 2, 3].map((a) => J[a].reduce((s, v, k) => s + v * r[k], 0));
    const dq = solve(JTJ, JTr.map((v) => -v));
    const q = prm.q.map((v, j) => clamp(v + dq[j], ...Q_BOUNDS[j]));
    const m = run({ ...prm, q }).m;
    const rn = residuals(m, target, q, q0);
    const cn = rn.reduce((s, v) => s + v * v, 0);
    if (cn < cost) {
      const done = cost - cn < 1e-3;
      prm.q = q; r = rn; cost = cn; cur = m; mu = Math.max(0.01, mu / 3);
      if (done) break;
    } else mu *= 4;
  }

  // 3) 남은 차이: 띠 보정(가슴·허리 가로/앞뒤, 어깨 넓힘, 팔 굵기) + 세로 비율 + 팔 벌림을 고정점 반복으로
  //    팔 벌림: 팔(손)과 몸통 사이가 ARM_GAP보다 좁으면 어깨에서 벌림(겹침 방지, 소매와 몸판 사이 공간)
  const lim = (v) => clamp(v, -0.15, 0.15);
  const need = ARM_GAP * (height / 170);
  let P, res;
  for (let it = 0; it < 6; it++) {
    P = deform(model, prm);
    res = measureBody(model, P);
    const m = res.m;
    const c = prm.corr;
    c.chestZ = lim((1 + c.chestZ) * (target.chestDepth / m.chestDepth) - 1);
    c.bellyZ = lim((1 + c.bellyZ) * (target.bellyDepth / m.bellyDepth) - 1);
    // 둘레는 가로가 약 60% 몫: 앞뒤 보정분을 뺀 나머지를 가로로
    c.chestX = lim(c.chestX + 1.6 * ((target.chestCirc - m.chestCirc) / m.chestCirc));
    c.bellyX = lim(c.bellyX + 1.6 * ((target.waistCirc - m.waistCirc) / m.waistCirc));
    // 어깨: 좌우 각각 (목표 − 실측)/2 만큼 바깥으로(cm), 팔 굵기: 둘레 비율
    c.shoulder = clamp(c.shoulder + (target.shoulderWidth - m.shoulderWidth) / 2, -0.03 * height, 0.04 * height);
    c.armR = lim((1 + c.armR) * (target.armCirc / m.armCirc) - 1);
    // 하체: 엉덩이·허벅지 둘레(치수 표에 있을 때만)
    if (body.hipCirc > 0 && m.hipCirc > 0) c.hip = clamp((1 + c.hip) * (body.hipCirc / m.hipCirc) - 1, -0.15, 0.2);
    if (body.thighCirc > 0 && m.thighCirc > 0) c.thigh = clamp((1 + c.thigh) * (body.thighCirc / m.thighCirc) - 1, -0.2, 0.3);
    prm.torsoScale *= clamp(body.torsoLength / m.torsoLength, 0.9, 1.1);
    prm.headScale *= clamp(body.headRatio / m.headRatio, 0.9, 1.1);
    prm.armScale = clamp(prm.armScale * (body.armLength / m.armLength), ARM_SCALE[0], ARM_SCALE[1]);
    // 새 판정(겨드랑이 접힘 아래만 봄)이 기본. legacyArmGap: true면 예전 판정(비교용)
    const g = armGap(model, P, res.L, res.arm.wrist[1], need, { legacy: opts.legacyArmGap ?? false });
    // 간격이 모자라면 그만큼 팔을 다시 올림(내린 각 → 원래 자세 → 최대 벌림 순).
    // 새 판정은 앞 반복에서 올렸던 팔이 여유가 생기면 다시 내림(요청한 각까지만): 초반 반복의 일시적인 끼임에 묶이지 않게
    if (g.extra > 0.004) prm.abduct = clamp(prm.abduct + g.extra, -armDown, MAX_ABDUCT);
    else if (!opts.legacyArmGap && g.slack > 0.004 && prm.abduct > -armDown) prm.abduct = Math.max(-armDown, prm.abduct - g.slack * 0.7);
  }
  P = deform(model, prm);
  res = measureBody(model, P);
  const residual = {};
  for (const k of ['chestCirc', 'waistCirc', 'chestDepth', 'bellyDepth', 'shoulderWidth', 'armCirc', 'torsoLength', 'headRatio', 'armLength', 'hipCirc', 'thighCirc']) {
    if (typeof body[k] !== 'number') continue;
    residual[k] = Math.round((res.m[k] - body[k]) * 1000) / 1000;
  }
  return { positions: P, params: prm, measured: res.m, target, residual, L: res.L, sp: res.sp, arm: res.arm, armR: res.armR, sections: res.sections };
}

/** 면적 가중 정점 법선 */
export function vertexNormals(P, indices) {
  const N = new Float32Array(P.length);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) { N[i] += nx; N[i + 1] += ny; N[i + 2] += nz; }
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
  }
  return N;
}
