// SDF → 삼각형 메시 (Naive Surface Nets).
// 속도: ① 8×8×8 블록마다 표면 근처에 영향을 주는 도형만 골라(culling) 평가
//       ② 표면에서 먼 블록은 부호만 채우고 건너뜀(narrow band)
//       ③ 좌우 대칭이라 x ≥ 0 절반만 평가하고 거울 복사
//       ④ 꼭짓점은 정확한 SDF로 한 번 뉴턴 투영 → 격자보다 작은 윤곽(복근 홈 등)도 살아남
//
// scene 인터페이스:
//   bounds: { min:[x,y,z], max:[x,y,z] }   (좌우 대칭, x는 −max..max)
//   prepare(cx, cy, cz, hd, band) → ctx | null   블록용 컨텍스트(도형 목록 등). null이면 비어 있음(바깥)
//   evalParts(ctx, x, y, z) → { surf, cut }     d = max(surf, cut). cut이 없으면 −Infinity
//   (eval만 있으면 cut 없음으로 처리)

const BLOCK = 8;

export function meshScene(scene, h, opts = {}) {
  const t0 = now();
  const { min, max } = scene.bounds;
  const pad = 2 * h;
  const halfX = Math.max(Math.abs(min[0]), Math.abs(max[0])) + pad;
  let nx = Math.ceil((2 * halfX) / h) + 1;
  if (nx % 2) nx++;
  const ny = Math.ceil((max[1] - min[1] + 2 * pad) / h) + 1;
  const nz = Math.ceil((max[2] - min[2] + 2 * pad) / h) + 1;
  const ox = -((nx - 1) / 2) * h;
  const oy = min[1] - pad;
  const oz = min[2] - pad;
  const X = (i) => ox + i * h;
  const Y = (j) => oy + j * h;
  const Z = (k) => oz + k * h;
  const N = nx * ny * nz;
  const val = new Float32Array(N).fill(1e3);
  const stride = [1, nx, nx * ny];
  const idx = (i, j, k) => i + nx * (j + ny * k);

  const evalD = scene.evalParts
    ? (ctx, x, y, z) => {
        const r = scene.evalParts(ctx, x, y, z);
        return r.surf > r.cut ? r.surf : r.cut;
      }
    : scene.eval;

  const half = nx / 2; // 오른쪽 절반의 첫 열
  const nbx = Math.ceil((nx - half) / BLOCK), nby = Math.ceil(ny / BLOCK), nbz = Math.ceil(nz / BLOCK);
  const blockCtx = new Array(nbx * nby * nbz).fill(null);
  const band = 2 * h;
  let evaluated = 0, blocksEval = 0;

  for (let bk = 0; bk < nbz; bk++) {
    for (let bj = 0; bj < nby; bj++) {
      for (let bi = 0; bi < nbx; bi++) {
        const i0 = half + bi * BLOCK, j0 = bj * BLOCK, k0 = bk * BLOCK;
        const i1 = Math.min(nx, i0 + BLOCK), j1 = Math.min(ny, j0 + BLOCK), k1 = Math.min(nz, k0 + BLOCK);
        const cx = (X(i0) + X(i1 - 1)) / 2, cy = (Y(j0) + Y(j1 - 1)) / 2, cz = (Z(k0) + Z(k1 - 1)) / 2;
        const hd = (Math.sqrt((i1 - i0 - 1) ** 2 + (j1 - j0 - 1) ** 2 + (k1 - k0 - 1) ** 2) * h) / 2;
        const ctx = scene.prepare(cx, cy, cz, hd, band);
        if (!ctx) continue; // 바깥(기본값 +)
        const dc = evalD(ctx, cx, cy, cz);
        let fill = null;
        if (Math.abs(dc) > 1.5 * hd + band) fill = dc > 0 ? 1e3 : -1e3;
        else {
          blockCtx[bi + nbx * (bj + nby * bk)] = ctx;
          blocksEval++;
        }
        for (let k = k0; k < k1; k++) {
          const z = Z(k);
          for (let j = j0; j < j1; j++) {
            const y = Y(j);
            let o = idx(i0, j, k);
            for (let i = i0; i < i1; i++, o++) {
              val[o] = fill ?? evalD(ctx, X(i), y, z);
            }
          }
        }
        if (fill === null) evaluated += (i1 - i0) * (j1 - j0) * (k1 - k0);
      }
    }
  }
  // 거울 복사
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const row = nx * (j + ny * k);
    for (let i = 0; i < half; i++) val[row + i] = val[row + nx - 1 - i];
  }
  const tSample = now();

  // ── Surface Nets: 부호가 바뀌는 셀마다 꼭짓점 1개.
  // 평가한 블록(과 그 아래쪽 경계 셀)만 훑음. 왼쪽 절반은 거울 셀.
  const cellVert = new Int32Array(N).fill(-1);
  const verts = [];
  const vertCell = [];
  const corner = new Float32Array(8);
  const cornerOff = [];
  for (let c = 0; c < 8; c++) cornerOff.push((c & 1) + nx * (((c >> 1) & 1) + ny * ((c >> 2) & 1)));
  const EDGES = [];
  for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) {
    const x = a ^ b;
    if (x === 1 || x === 2 || x === 4) EDGES.push([a, b]);
  }
  const visited = new Uint8Array(N);
  const doCell = (i, j, k) => {
    if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) return;
    const o = idx(i, j, k);
    if (visited[o]) return;
    visited[o] = 1;
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      const v = val[o + cornerOff[c]];
      corner[c] = v;
      if (v < 0) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) return;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (let e = 0; e < 12; e++) {
      const a = EDGES[e][0], b = EDGES[e][1];
      const va = corner[a], vb = corner[b];
      if ((va < 0) === (vb < 0)) continue;
      const t = va / (va - vb);
      sx += (a & 1) + ((b & 1) - (a & 1)) * t;
      sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
      sz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
      cnt++;
    }
    cellVert[o] = verts.length / 3;
    verts.push(X(i) + (sx / cnt) * h, Y(j) + (sy / cnt) * h, Z(k) + (sz / cnt) * h);
    vertCell.push(o);
  };
  for (let bk = 0; bk < nbz; bk++) for (let bj = 0; bj < nby; bj++) for (let bi = 0; bi < nbx; bi++) {
    if (!blockCtx[bi + nbx * (bj + nby * bk)]) continue;
    const i0 = half + bi * BLOCK, j0 = bj * BLOCK, k0 = bk * BLOCK;
    const i1 = Math.min(nx, i0 + BLOCK), j1 = Math.min(ny, j0 + BLOCK), k1 = Math.min(nz, k0 + BLOCK);
    for (let k = k0 - 1; k < k1; k++) for (let j = j0 - 1; j < j1; j++) for (let i = i0 - 1; i < i1; i++) {
      doCell(i, j, k);
      doCell(nx - 2 - i, j, k);
    }
  }

  // ── 면: 꼭짓점이 있는 셀의 바닥 모서리에서 나가는 3개 변 중 부호가 바뀌는 변마다,
  //    그 변을 둘러싼 4개 셀의 꼭짓점을 사각형으로
  const quads = [];
  for (let n = 0; n < vertCell.length; n++) {
    const o = vertCell[n];
    const v0 = val[o] < 0;
    for (let axis = 0; axis < 3; axis++) {
      const v1 = val[o + stride[axis]] < 0;
      if (v0 === v1) continue;
      const u = stride[(axis + 1) % 3], w = stride[(axis + 2) % 3];
      if (o - u - w < 0) continue;
      const a = cellVert[o], b = cellVert[o - u], c = cellVert[o - u - w], d = cellVert[o - w];
      if (a < 0 || b < 0 || c < 0 || d < 0) continue;
      if (v0) quads.push(a, b, c, d);
      else quads.push(a, d, c, b);
    }
  }
  const tNets = now();

  // ── 꼭짓점 다듬기: 정확한 SDF로 표면에 투영 + 법선 + (있으면) 잘린 면 분류
  const nv = verts.length / 3;
  const pos = new Float32Array(verts);
  const nrm = new Float32Array(nv * 3);
  const code = new Uint8Array(nv);
  const e = Math.min(0.08, h * 0.1);
  const ctxAt = (x, y, z) => {
    const si = Math.round((Math.abs(x) - ox) / h);
    const bi = Math.floor((si - half) / BLOCK);
    const bj = Math.floor((y - oy) / h / BLOCK);
    const bk = Math.floor((z - oz) / h / BLOCK);
    if (bi < 0 || bj < 0 || bk < 0 || bi >= nbx || bj >= nby || bk >= nbz) return null;
    return blockCtx[bi + nbx * (bj + nby * bk)];
  };
  const fallbackCtx = (x, y, z) => ctxAt(x, y, z) ?? scene.prepare(Math.abs(x), y, z, h * 2, band);
  const hasCut = !!scene.evalParts;
  // which: 0 = 옷/몸 표면, 1 = 자르는 면
  const f1 = hasCut
    ? (ctx, x, y, z, which) => { const r = scene.evalParts(ctx, x, y, z); return which ? r.cut : r.surf; }
    : (ctx, x, y, z) => scene.eval(ctx, x, y, z);
  // 사면체 4점 기울기(iq): 값 4번으로 거리와 기울기를 함께
  const g = [0, 0, 0];
  const tetra = (ctx, x, y, z, which) => {
    const a = f1(ctx, x + e, y - e, z - e, which);
    const b = f1(ctx, x - e, y - e, z + e, which);
    const c = f1(ctx, x - e, y + e, z - e, which);
    const d = f1(ctx, x + e, y + e, z + e, which);
    g[0] = (a - b - c + d) / (4 * e);
    g[1] = (-a - b + c + d) / (4 * e);
    g[2] = (-a + b - c + d) / (4 * e);
    return (a + b + c + d) / 4;
  };
  const p = [0, 0, 0];
  const project = (ctx, which, maxMove) => {
    const v = tetra(ctx, p[0], p[1], p[2], which);
    if (!Number.isFinite(v)) return;
    const g2 = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
    if (g2 < 1e-8) return;
    let s = v / g2;
    const len = Math.abs(s) * Math.sqrt(g2);
    if (len > maxMove) s *= maxMove / len;
    p[0] -= g[0] * s; p[1] -= g[1] * s; p[2] -= g[2] * s;
  };
  const writeNormal = (ctx, v) => {
    tetra(ctx, p[0], p[1], p[2], 0);
    const len = Math.hypot(g[0], g[1], g[2]) || 1;
    nrm[v * 3] = g[0] / len; nrm[v * 3 + 1] = g[1] / len; nrm[v * 3 + 2] = g[2] / len;
    pos[v * 3] = p[0]; pos[v * 3 + 1] = p[1]; pos[v * 3 + 2] = p[2];
  };

  for (let v = 0; v < nv; v++) {
    p[0] = pos[v * 3]; p[1] = pos[v * 3 + 1]; p[2] = pos[v * 3 + 2];
    const ctx = fallbackCtx(p[0], p[1], p[2]);
    if (!ctx) continue;
    if (hasCut) {
      const r = scene.evalParts(ctx, p[0], p[1], p[2]);
      if (r.cut > r.surf) code[v] = 1;
    }
    if (!code[v]) {
      // 투영할 때 구한 기울기를 법선으로 재사용(투영 거리 ≤ h/2라 방향 차이 무시 가능)
      project(ctx, 0, h * 0.9);
      const len = Math.hypot(g[0], g[1], g[2]) || 1;
      nrm[v * 3] = g[0] / len; nrm[v * 3 + 1] = g[1] / len; nrm[v * 3 + 2] = g[2] / len;
      pos[v * 3] = p[0]; pos[v * 3 + 1] = p[1]; pos[v * 3 + 2] = p[2];
    } else writeNormal(ctx, v);
  }

  // 잘린 면(밑단·목둘레·소매 끝 뚜껑) 제거: 모든 꼭짓점이 잘린 쪽이면 버림.
  // 남은 면에 붙은 잘린 꼭짓점은 테두리 → 옷 표면과 자르는 면이 만나는 곡선으로 옮김
  const keepQuad = [];
  const rim = new Uint8Array(nv);
  for (let q = 0; q < quads.length; q += 4) {
    const a = quads[q], b = quads[q + 1], c = quads[q + 2], d = quads[q + 3];
    if (code[a] && code[b] && code[c] && code[d]) continue;
    keepQuad.push(a, b, c, d);
    for (const x of [a, b, c, d]) if (code[x]) rim[x] = 1;
  }
  for (let v = 0; v < nv; v++) {
    if (!rim[v]) continue;
    p[0] = pos[v * 3]; p[1] = pos[v * 3 + 1]; p[2] = pos[v * 3 + 2];
    const ctx = fallbackCtx(p[0], p[1], p[2]);
    if (!ctx) continue;
    for (let it = 0; it < 4; it++) {
      project(ctx, 0, h);
      project(ctx, 1, h);
    }
    writeNormal(ctx, v);
  }

  // 사각형 → 삼각형(짧은 대각선), 쓰는 꼭짓점만 남김
  const remap = new Int32Array(nv).fill(-1);
  let count = 0;
  const tris = [];
  const d2 = (a, b) => (pos[a * 3] - pos[b * 3]) ** 2 + (pos[a * 3 + 1] - pos[b * 3 + 1]) ** 2 + (pos[a * 3 + 2] - pos[b * 3 + 2]) ** 2;
  for (let q = 0; q < keepQuad.length; q += 4) {
    const [a, b, c, d] = [keepQuad[q], keepQuad[q + 1], keepQuad[q + 2], keepQuad[q + 3]];
    if (d2(a, c) <= d2(b, d)) tris.push(a, b, c, a, c, d);
    else tris.push(a, b, d, b, c, d);
  }
  for (const v of tris) if (remap[v] < 0) remap[v] = count++;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const rimOut = new Uint8Array(count);
  for (let v = 0; v < nv; v++) {
    const r = remap[v];
    if (r < 0) continue;
    positions.set(pos.subarray(v * 3, v * 3 + 3), r * 3);
    normals.set(nrm.subarray(v * 3, v * 3 + 3), r * 3);
    rimOut[r] = rim[v];
  }
  const indices = new Uint32Array(tris.length);
  for (let t = 0; t < tris.length; t++) indices[t] = remap[tris[t]];

  const tEnd = now();
  return {
    positions,
    normals,
    indices,
    rim: rimOut,
    stats: {
      grid: [nx, ny, nz],
      h,
      evaluated,
      blocksEval,
      vertices: count,
      triangles: indices.length / 3,
      ms: { sample: tSample - t0, nets: tNets - tSample, refine: tEnd - tNets, total: tEnd - t0 },
    },
  };
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** 도형 목록 하나로 된 장면(몸) */
export function listScene(list, { cullList, evalList }) {
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of list) {
    if (p.op !== 0) continue;
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], p.min[a] - p.k);
      max[a] = Math.max(max[a], p.max[a] + p.k);
    }
  }
  min[0] = -max[0];
  return {
    bounds: { min, max },
    prepare(cx, cy, cz, hd, band) {
      const l = cullList(list, cx, cy, cz, hd, band);
      return l.some((p) => p.op === 0) ? l : null;
    },
    eval: (l, x, y, z) => evalList(l, x, y, z),
  };
}
