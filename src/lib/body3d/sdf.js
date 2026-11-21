// 3D 마네킹용 부호 거리 함수(SDF) 도구. 단위 cm, y 위쪽, z 앞쪽(+z = 몸 앞), x 옆.
// 몸·옷은 좌우 대칭이라 모든 도형을 x ≥ 0 쪽에만 두고 |x|로 평가함(짝 도형은 자동으로 거울상).
// React·three.js 없는 순수 함수 — Web Worker와 node:test 양쪽에서 씀.

export const OP_ADD = 0; // smooth union
export const OP_SUB = 1; // smooth subtraction (오목한 홈)

const T_ELLIPSOID = 1;
const T_ROUNDCONE = 2;
const T_LOFT = 3;
const T_ROUNDBOX = 4;
const T_CUSTOM = 5;

/** 다항식 smooth min. k = 섞이는 폭(cm). 클수록 이음새가 둥글고 흐림 */
export function smin(a, b, k) {
  if (k <= 0) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return (a < b ? a : b) - h * h * k * 0.25;
}
export function smax(a, b, k) {
  return -smin(-a, -b, k);
}

const DEG = Math.PI / 180;

/** 오일러 각(도, X→Y→Z 순서로 회전)으로 로컬→월드 회전 행렬(행 우선 3×3) */
export function rotationMatrix(rx = 0, ry = 0, rz = 0) {
  const [cx, sx] = [Math.cos(rx * DEG), Math.sin(rx * DEG)];
  const [cy, sy] = [Math.cos(ry * DEG), Math.sin(ry * DEG)];
  const [cz, sz] = [Math.cos(rz * DEG), Math.sin(rz * DEG)];
  // R = Rz · Ry · Rx
  return [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ];
}

/** 3×3 행렬 곱(행 우선) */
export function mat3mul(A, B) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  return out;
}

/** rot: 오일러 각 [rx, ry, rz](도) 또는 { m: 3×3 행렬 } */
function toMatrix(rot) {
  return rot && rot.m ? rot.m : rotationMatrix(...rot);
}

/** 회전된 상자(반 크기 e)의 월드 AABB 반 크기 */
function rotatedExtent(M, e) {
  return [0, 1, 2].map((i) => Math.abs(M[i * 3]) * e[0] + Math.abs(M[i * 3 + 1]) * e[1] + Math.abs(M[i * 3 + 2]) * e[2]);
}

function finish(prim, min, max, opts) {
  prim.op = opts.op ?? OP_ADD;
  prim.k = opts.k ?? 1;
  prim.tag = opts.tag ?? '';
  // |x|로 평가하므로 AABB도 x ≥ 0 쪽으로 접음
  prim.min = [Math.max(0, min[0]), min[1], min[2]];
  if (min[0] < 0 && max[0] > 0) prim.min[0] = 0;
  else if (max[0] <= 0) prim.min[0] = -max[0];
  prim.max = [Math.max(Math.abs(min[0]), Math.abs(max[0])), max[1], max[2]];
  // 근사 SDF가 실제보다 크게 나올 수 있는 정도(culling 여유)
  prim.slack = opts.slack ?? 0.5;
  return prim;
}

/** 타원체. c 중심, r 반지름 [rx, ry, rz], rot 오일러 각(도) */
export function ellipsoid(c, r, rot = [0, 0, 0], opts = {}) {
  const M = toMatrix(rot);
  const e = rotatedExtent(M, r);
  return finish(
    { type: T_ELLIPSOID, c, r, Mt: [M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]] },
    [c[0] - e[0], c[1] - e[1], c[2] - e[2]],
    [c[0] + e[0], c[1] + e[1], c[2] + e[2]],
    { slack: Math.max(...r) * 0.15, ...opts },
  );
}

/** 두 끝 반지름이 다른 캡슐(라운드 콘). 팔·다리 뼈대 */
export function roundCone(a, b, ra, rb, opts = {}) {
  const R = Math.max(ra, rb);
  const ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2;
  const rr = ra - rb;
  return finish(
    { type: T_ROUNDCONE, a, ba, ra, rb, l2, rr, a2: l2 - rr * rr, il2: 1 / l2 },
    [0, 1, 2].map((i) => Math.min(a[i], b[i]) - R),
    [0, 1, 2].map((i) => Math.max(a[i], b[i]) + R),
    { slack: 0.05, ...opts },
  );
}

/** 모서리가 둥근 회전 상자. 손바닥·손가락 덩어리 */
export function roundBox(c, half, radius, rot = [0, 0, 0], opts = {}) {
  const M = toMatrix(rot);
  const full = half.map((h) => h + radius);
  const e = rotatedExtent(M, full);
  return finish(
    { type: T_ROUNDBOX, c, half, radius, Mt: [M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]] },
    [c[0] - e[0], c[1] - e[1], c[2] - e[2]],
    [c[0] + e[0], c[1] + e[1], c[2] + e[2]],
    { slack: 0.05, ...opts },
  );
}

/**
 * 몸통 로프트: 높이 y마다 가로 반폭 a, 앞 깊이 f(+z), 뒤 깊이 b(−z), 단면 지수 n(2=타원, 클수록 각진 통)인
 * 수퍼타원 단면을 쌓은 도형. 앞·뒤 깊이를 따로 두어 가슴·배는 앞으로, 견갑·엉덩이는 뒤로 나옴(척추 S라인).
 * sections: [{ y, a, f, b, n, zc? }] (y 오름차순). zc는 단면 중심의 z 이동.
 */
export function loft(sections, opts = {}) {
  const step = opts.step ?? 0.5;
  const y0 = sections[0].y;
  const y1 = sections[sections.length - 1].y;
  const count = Math.max(2, Math.ceil((y1 - y0) / step) + 1);
  const keys = ['a', 'f', 'b', 'n', 'zc'];
  const table = new Float32Array(count * 6); // a, f, b, n, zc, slopeCorrection
  // 키프레임 사이는 단조 3차 보간(Fritsch–Carlson): 오버슈트 없이 매끄럽고(C1), 극값에서만 기울기 0
  const val = (s, key) => (key === 'zc' ? s.zc ?? 0 : s[key]);
  const n = sections.length;
  const tangents = keys.map((key) => {
    const v = sections.map((sec) => val(sec, key));
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push((v[i + 1] - v[i]) / (sections[i + 1].y - sections[i].y || 1));
    const m = new Array(n);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) m[i] = 0;
      else {
        const h0 = sections[i].y - sections[i - 1].y, h1 = sections[i + 1].y - sections[i].y;
        m[i] = (3 * (h0 + h1)) / ((2 * h1 + h0) / d[i - 1] + (h1 + 2 * h0) / d[i]);
      }
    }
    return { v, m };
  });
  for (let i = 0; i < count; i++) {
    const y = Math.min(y1, y0 + i * step);
    let j = 0;
    while (j < n - 2 && y > sections[j + 1].y) j++;
    const h = sections[j + 1].y - sections[j].y || 1;
    const t = (y - sections[j].y) / h;
    const t2 = t * t, t3 = t2 * t;
    keys.forEach((key, ki) => {
      const { v, m } = tangents[ki];
      table[i * 6 + ki] = (2 * t3 - 3 * t2 + 1) * v[j] + (t3 - 2 * t2 + t) * h * m[j] + (-2 * t3 + 3 * t2) * v[j + 1] + (t3 - t2) * h * m[j + 1];
    });
  }
  // 높이 방향 기울기만큼 거리 보정(경사가 급한 곳에서 거리를 과대평가하지 않게)
  let maxR = 0, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const o = i * 6;
    const prev = Math.max(0, i - 1) * 6, next = Math.min(count - 1, i + 1) * 6;
    const span = (Math.min(count - 1, i + 1) - Math.max(0, i - 1)) * step || 1;
    const slope = Math.max(
      Math.abs(table[next] - table[prev]),
      Math.abs(table[next + 1] - table[prev + 1]),
      Math.abs(table[next + 2] - table[prev + 2]),
    ) / span;
    table[o + 5] = 1 / Math.sqrt(1 + slope * slope);
    maxR = Math.max(maxR, table[o]);
    minZ = Math.min(minZ, table[o + 4] - table[o + 2]);
    maxZ = Math.max(maxZ, table[o + 4] + table[o + 1]);
  }
  return finish(
    { type: T_LOFT, table, y0, y1, step, count, capR: opts.cap ?? 0 },
    [-maxR, y0, minZ],
    [maxR, y1, maxZ],
    { slack: 0.6, ...opts },
  );
}

/** 직접 만든 거리 함수(옷 로프트 등). fn(x, y, z) → 거리 */
export function custom(fn, min, max, opts = {}) {
  return finish({ type: T_CUSTOM, fn }, min, max, opts);
}

/** 로프트 단면 한 장의 값(a, f, b, n, zc) — 측정·테스트용 */
export function loftSectionAt(prim, y) {
  const u = Math.min(prim.count - 1, Math.max(0, (y - prim.y0) / prim.step));
  const i = Math.min(prim.count - 2, Math.floor(u));
  const t = u - i;
  const o = i * 6, p = (i + 1) * 6, T = prim.table;
  const L = (k) => T[o + k] + (T[p + k] - T[o + k]) * t;
  return { a: L(0), f: L(1), b: L(2), n: L(3), zc: L(4), corr: L(5) };
}

/** 2D 수퍼타원 근사 거리: (f−1)/|∇f| */
function superEllipse2D(x, z, a, bz, n) {
  const u = Math.abs(x) / a, v = Math.abs(z) / bz;
  if (n === 2) {
    const f = Math.sqrt(u * u + v * v);
    if (f < 1e-6) return -Math.min(a, bz);
    const g = Math.sqrt((u * u) / (a * a) + (v * v) / (bz * bz)) / f;
    return (f - 1) / g;
  }
  const un = u ** n, vn = v ** n;
  const s = un + vn;
  if (s < 1e-12) return -Math.min(a, bz);
  const f = s ** (1 / n);
  // ∂f/∂x = f^(1−n) · u^(n−1) / a
  const fp = f ** (1 - n);
  const gx = (fp * (u > 0 ? un / u : 0)) / a;
  const gz = (fp * (v > 0 ? vn / v : 0)) / bz;
  const g = Math.sqrt(gx * gx + gz * gz) || 1e-6;
  return (f - 1) / g;
}

function evalLoft(p, x, y, z) {
  const u = (y - p.y0) / p.step;
  let i, t;
  if (u <= 0) { i = 0; t = 0; } else if (u >= p.count - 1) { i = p.count - 2; t = 1; } else { i = Math.floor(u); t = u - i; }
  const T = p.table, o = i * 6, q = o + 6;
  const a = T[o] + (T[q] - T[o]) * t;
  const f = T[o + 1] + (T[q + 1] - T[o + 1]) * t;
  const b = T[o + 2] + (T[q + 2] - T[o + 2]) * t;
  const n = T[o + 3] + (T[q + 3] - T[o + 3]) * t;
  const zc = T[o + 4] + (T[q + 4] - T[o + 4]) * t;
  const corr = T[o + 5] + (T[q + 5] - T[o + 5]) * t;
  const zz = z - zc;
  const d2 = superEllipse2D(x, zz, a, zz >= 0 ? f : b, n) * corr;
  // 위·아래 끝은 평평하게 자름(다른 덩어리가 덮음)
  const dy = Math.max(p.y0 - y, y - p.y1);
  if (dy > 0) return d2 > 0 ? Math.sqrt(d2 * d2 + dy * dy) : dy;
  return Math.max(d2, dy);
}

/** 도형 하나의 거리(x는 이미 |x|) */
export function evalPrim(p, x, y, z) {
  switch (p.type) {
    case T_ELLIPSOID: {
      const dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
      const M = p.Mt;
      const lx = (M[0] * dx + M[1] * dy + M[2] * dz) / p.r[0];
      const ly = (M[3] * dx + M[4] * dy + M[5] * dz) / p.r[1];
      const lz = (M[6] * dx + M[7] * dy + M[8] * dz) / p.r[2];
      const k0 = Math.sqrt(lx * lx + ly * ly + lz * lz);
      const k1 = Math.sqrt((lx * lx) / (p.r[0] * p.r[0]) + (ly * ly) / (p.r[1] * p.r[1]) + (lz * lz) / (p.r[2] * p.r[2]));
      if (k1 < 1e-9) return -Math.min(p.r[0], p.r[1], p.r[2]);
      return (k0 * (k0 - 1)) / k1;
    }
    case T_ROUNDCONE: {
      const pax = x - p.a[0], pay = y - p.a[1], paz = z - p.a[2];
      const [bx, by, bz] = p.ba;
      const l2 = p.l2;
      const yy = pax * bx + pay * by + paz * bz;
      const zz = yy - l2;
      const qx = pax * l2 - bx * yy, qy = pay * l2 - by * yy, qz = paz * l2 - bz * yy;
      const x2 = qx * qx + qy * qy + qz * qz;
      const y2 = yy * yy * l2;
      const z2 = zz * zz * l2;
      const k = Math.sign(p.rr) * p.rr * p.rr * x2;
      if (Math.sign(zz) * p.a2 * z2 > k) return Math.sqrt(x2 + z2) * p.il2 - p.rb;
      if (Math.sign(yy) * p.a2 * y2 < k) return Math.sqrt(x2 + y2) * p.il2 - p.ra;
      return (Math.sqrt(x2 * p.a2 * p.il2) + yy * p.rr) * p.il2 - p.ra;
    }
    case T_LOFT:
      return evalLoft(p, x, y, z);
    case T_ROUNDBOX: {
      const dx = x - p.c[0], dy = y - p.c[1], dz = z - p.c[2];
      const M = p.Mt;
      const qx = Math.abs(M[0] * dx + M[1] * dy + M[2] * dz) - p.half[0];
      const qy = Math.abs(M[3] * dx + M[4] * dy + M[5] * dz) - p.half[1];
      const qz = Math.abs(M[6] * dx + M[7] * dy + M[8] * dz) - p.half[2];
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
      return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - p.radius;
    }
    case T_CUSTOM:
      return p.fn(x, y, z);
    default:
      return 1e9;
  }
}

/** 도형 목록을 순서대로 합침. x에는 원래 x를 넣음(내부에서 |x|) */
export function evalList(list, x, y, z) {
  const ax = x < 0 ? -x : x;
  let d = 1e9;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const v = evalPrim(p, ax, y, z);
    if (p.op === OP_ADD) d = smin(d, v, p.k);
    else d = smax(d, -v, p.k);
  }
  return d;
}

/** 점(|x| 기준)에서 도형 AABB까지 거리(안이면 0) */
export function aabbDistance(p, x, y, z) {
  const dx = Math.max(p.min[0] - x, 0, x - p.max[0]);
  const dy = Math.max(p.min[1] - y, 0, y - p.max[1]);
  const dz = Math.max(p.min[2] - z, 0, z - p.max[2]);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * 중심 (x, y, z), 반대각선 hd인 상자 안 어딘가에서 표면 근처(band)에 영향을 줄 수 있는 도형만 남김.
 * 순서는 유지(smooth union은 순서에 따라 결과가 조금 달라짐).
 */
export function cullList(list, x, y, z, hd, band) {
  const ax = Math.abs(x);
  const out = [];
  for (const p of list) {
    if (aabbDistance(p, ax, y, z) - hd <= band + p.k + p.slack) out.push(p);
  }
  return out;
}

/** 수치 기울기(정규화된 법선) */
export function gradient(fn, x, y, z, e = 0.05) {
  const gx = fn(x + e, y, z) - fn(x - e, y, z);
  const gy = fn(x, y + e, z) - fn(x, y - e, z);
  const gz = fn(x, y, z + e) - fn(x, y, z - e);
  const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
  return [gx / len, gy / len, gz / len];
}

/**
 * 원점 o에서 방향 dir로 나가며 처음으로 표면(거리 0)을 지나는 위치까지의 거리.
 * 측정(옆모습 두께 등)·옷 단면 추출용. 못 찾으면 null.
 */
export function rayExit(fn, o, dir, maxT = 80, step = 0.4) {
  let prevT = 0;
  let prev = fn(o[0], o[1], o[2]);
  if (prev > 0) return null; // 시작점이 몸 밖
  for (let t = step; t <= maxT; t += step) {
    const v = fn(o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t);
    if (v > 0) {
      let lo = prevT, hi = t;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (fn(o[0] + dir[0] * mid, o[1] + dir[1] * mid, o[2] + dir[2] * mid) > 0) hi = mid;
        else lo = mid;
      }
      return (lo + hi) / 2;
    }
    prevT = t;
    prev = v;
  }
  return null;
}
