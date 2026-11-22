// 삼각형 메시를 수평면으로 잘라 단면(볼록 껍질)을 재는 도구. 줄자처럼 오목한 곳은 건너뜀.
// 좌표: cm, 위 +y, 앞 +z, 옆 +x.

/** 높이 y에서 삼각형 목록(tris: 정점 번호 3개씩)과 만나는 점들(x, z 번갈아) */
export function slicePoints(P, tris, y, filter = null) {
  const out = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    const ya = P[a * 3 + 1], yb = P[b * 3 + 1], yc = P[c * 3 + 1];
    if ((ya < y && yb < y && yc < y) || (ya > y && yb > y && yc > y)) continue;
    const edge = (i, j, yi, yj) => {
      if ((yi - y) * (yj - y) > 0 || yi === yj) return;
      const s = (y - yi) / (yj - yi);
      const x = P[i * 3] + (P[j * 3] - P[i * 3]) * s;
      const z = P[i * 3 + 2] + (P[j * 3 + 2] - P[i * 3 + 2]) * s;
      if (!filter || filter(x, z)) out.push(x, z);
    };
    edge(a, b, ya, yb);
    edge(b, c, yb, yc);
    edge(c, a, yc, ya);
  }
  return out;
}

/** 볼록 껍질(반시계, [x, z] 배열). 점이 3개 미만이면 빈 배열 */
export function convexHull(pts) {
  const n = pts.length / 2;
  if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => pts[i * 2] - pts[j * 2] || pts[i * 2 + 1] - pts[j * 2 + 1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const i of idx) {
    const p = [pts[i * 2], pts[i * 2 + 1]];
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let k = idx.length - 1; k >= 0; k--) {
    const i = idx[k];
    const p = [pts[i * 2], pts[i * 2 + 1]];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export function hullPerimeter(h) {
  let s = 0;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}

export function hullBounds(h) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of h) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

/**
 * 반직선 o + t·(dx, dz)와 볼록 다각형의 교차 거리. mode 'exit'(안에서 나가는 점, 가장 먼 교차) | 'entry'(가장 가까운 교차)
 * 교차가 없으면 exit → 0, entry → Infinity
 */
export function rayHull(h, ox, oz, dx, dz, mode = 'exit') {
  let best = mode === 'exit' ? 0 : Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const ax = a[0] - ox, az = a[1] - oz;
    const t = (ax * ez - az * ex) / den;
    const s = (ax * dz - az * dx) / den;
    if (t < 0 || s < -1e-9 || s > 1 + 1e-9) continue;
    if (mode === 'exit' ? t > best : t < best) best = t;
  }
  return best;
}

/** 높이 y 단면의 볼록 껍질 + 둘레·앞뒤·폭 */
export function section(P, tris, y, filter = null) {
  const hull = convexHull(slicePoints(P, tris, y, filter));
  if (!hull.length) return null;
  const b = hullBounds(hull);
  return {
    y,
    hull,
    perimeter: hullPerimeter(hull),
    front: b.maxZ,
    back: b.minZ,
    depth: b.maxZ - b.minZ,
    half: Math.max(b.maxX, -b.minX),
    zc: (b.maxZ + b.minZ) / 2,
    ...b,
  };
}

/**
 * 같은 메시를 여러 높이에서 자를 때 빠르게: 삼각형을 2cm 높이 칸에 미리 나눠 둠.
 * @returns (y, filter?) => 점 배열(x, z 번갈아)
 */
export function makeSlicer(P, tris, cell = 2) {
  let minY = Infinity, maxY = -Infinity;
  for (let t = 0; t < tris.length; t++) {
    const y = P[tris[t] * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const nb = Math.max(1, Math.ceil((maxY - minY) / cell) + 1);
  const buckets = Array.from({ length: nb }, () => []);
  for (let t = 0; t < tris.length; t += 3) {
    const ys = [P[tris[t] * 3 + 1], P[tris[t + 1] * 3 + 1], P[tris[t + 2] * 3 + 1]];
    const b0 = Math.floor((Math.min(...ys) - minY) / cell), b1 = Math.floor((Math.max(...ys) - minY) / cell);
    for (let b = b0; b <= b1; b++) buckets[b].push(tris[t], tris[t + 1], tris[t + 2]);
  }
  const packed = buckets.map((b) => Uint32Array.from(b));
  return (y, filter = null) => {
    const b = Math.floor((y - minY) / cell);
    if (b < 0 || b >= nb) return [];
    return slicePoints(P, packed[b], y, filter);
  };
}
