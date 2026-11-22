// MakeHuman OBJ → 마네킹 GLB(public/models/male.glb, female.glb).
//
//   node scripts/buildMannequin.js [OBJ 폴더]      (기본: C:\dev\makehuman-exports 또는 MAKEHUMAN_DIR)
//
// 입력: 성별마다 {gender}_base.obj + 슬라이더 하나씩만 바꾼 6개 OBJ(같은 자세 Standing02, 단위 cm, 발이 바닥).
// 출력: base 메시 + 6개 morph target(base와의 차이값) + 정점 라벨(_SEG 팔/몸, _ARMW 팔 회전 가중치)
//       + 기준점 정점 번호(scene extras). 텍스처·재질·눈 등 부속물은 버림.
// 크기: 위치 14비트 양자화(KHR_mesh_quantization) + meshopt 압축(EXT_meshopt_compression).
//
// OBJ 폴더는 레포 밖에 두고 커밋하지 않음(에셋 출처: MakeHuman 1.3.0, CC0).
import { readFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { readMannequinGlb } from '../src/lib/body3d/glb.js';
import { slicePoints, convexHull, hullPerimeter } from '../src/lib/body3d/meshSection.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.argv[2] || process.env.MAKEHUMAN_DIR || 'C:/dev/makehuman-exports';
const OUT = join(ROOT, 'public', 'models');
export const TARGETS = ['muscle_high', 'muscle_low', 'weight_high', 'weight_low', 'torso_deep', 'shoulder_wide'];
const GENDERS = ['male', 'female'];
const axes = JSON.parse(readFileSync(join(ROOT, 'data', 'bodyAxes.json'), 'utf8'));

class BuildError extends Error {}

// ───────── OBJ ─────────

/** OBJ → { v: Float64Array(전체 정점), groups: [{ name, faces: number[][] }] } (텍스처 좌표는 버림) */
function parseObj(path) {
  const v = [];
  const groups = [];
  let cur = null;
  const group = (name) => {
    cur = groups.find((g) => g.name === name) ?? { name, faces: [] };
    if (!groups.includes(cur)) groups.push(cur);
  };
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const p = line.split(/\s+/);
      v.push(+p[1], +p[2], +p[3]);
    } else if (line.startsWith('g ') || line.startsWith('o ')) {
      group(line.slice(2).trim());
    } else if (line.startsWith('f ')) {
      if (!cur) group('default');
      cur.faces.push(line.split(/\s+/).slice(1).map((s) => {
        const i = parseInt(s, 10);
        return i < 0 ? v.length / 3 + i : i - 1;
      }));
    }
  }
  return { v: Float64Array.from(v), groups };
}

/** 몸 그룹만: 이름에 body/base가 들어간 그룹(없으면 면이 가장 많은 그룹). 눈·눈썹·이 같은 부속물 제외 */
function bodyGroup(obj) {
  const named = obj.groups.filter((g) => /body|base|human/i.test(g.name) && !/eye|brow|lash|teeth|tongue|hair/i.test(g.name));
  const pool = named.length ? named : obj.groups;
  return pool.reduce((a, b) => (b.faces.length > a.faces.length ? b : a));
}

function loadGender(gender) {
  const files = ['base', ...TARGETS].map((t) => join(SRC, `${gender}_${t}.obj`));
  for (const f of files) if (!existsSync(f)) throw new BuildError(`입력 파일이 없음: ${f}`);
  const objs = files.map(parseObj);
  const groups = objs.map(bodyGroup);
  const base = objs[0], bg = groups[0];
  // 정점 수·면(정점 순서) 비교: 하나라도 다르면 차이값을 만들 수 없으므로 중단
  objs.forEach((o, i) => {
    const name = `${gender}_${['base', ...TARGETS][i]}.obj`;
    if (o.v.length !== base.v.length) {
      throw new BuildError(`${name}: 정점 수가 base와 다름 (${o.v.length / 3} vs ${base.v.length / 3}). 같은 설정(프록시·부속물)으로 다시 내보내 주세요.`);
    }
    const g = groups[i];
    if (g.faces.length !== bg.faces.length || g.faces.some((f, k) => f.length !== bg.faces[k].length || f.some((x, j) => x !== bg.faces[k][j]))) {
      throw new BuildError(`${name}: 면(정점 순서)이 base와 다름. 같은 메시 토폴로지로 다시 내보내 주세요.`);
    }
  });
  // 몸 그룹이 쓰는 정점만 원래 순서대로 남김
  const used = new Int32Array(base.v.length / 3).fill(-1);
  let n = 0;
  for (const f of bg.faces) for (const i of f) if (used[i] < 0) used[i] = 0;
  for (let i = 0; i < used.length; i++) if (used[i] === 0) used[i] = n++;
  const pick = (o) => {
    const out = new Float64Array(n * 3);
    for (let i = 0; i < used.length; i++) if (used[i] >= 0) for (let k = 0; k < 3; k++) out[used[i] * 3 + k] = o.v[i * 3 + k];
    return out;
  };
  const faces = bg.faces.map((f) => f.map((i) => used[i]));
  const dropped = objs[0].groups.filter((g) => g !== bg).map((g) => g.name);
  return { shapes: objs.map(pick), faces, n, dropped };
}

// ───────── 메시 도구 ─────────

function neighbors(n, faces) {
  const nb = Array.from({ length: n }, () => new Set());
  for (const f of faces) for (let i = 0; i < f.length; i++) {
    const a = f[i], b = f[(i + 1) % f.length];
    nb[a].add(b); nb[b].add(a);
  }
  return nb.map((s) => Int32Array.from(s));
}

const len3 = (P, a, b) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);

/** 정점 그래프 위 최단거리(측지선 근사) */
function geodesic(P, nb, src) {
  const n = nb.length;
  const d = new Float64Array(n).fill(Infinity);
  const heap = [[0, src]];
  d[src] = 0;
  const done = new Uint8Array(n);
  const up = (i) => { while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const down = (i) => { for (;;) { const a = 2 * i + 1, b = a + 1; let s = i; if (a < heap.length && heap[a][0] < heap[s][0]) s = a; if (b < heap.length && heap[b][0] < heap[s][0]) s = b; if (s === i) return; [heap[s], heap[i]] = [heap[i], heap[s]]; i = s; } };
  while (heap.length) {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) { heap[0] = last; down(0); }
    const [du, u] = top;
    if (done[u]) continue;
    done[u] = 1;
    for (const v of nb[u]) {
      const w = du + len3(P, u, v);
      if (w < d[v]) { d[v] = w; heap.push([w, v]); up(heap.length - 1); }
    }
  }
  return d;
}

const smoothstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

/** 가중치 w(0~1)만큼 Taubin 스무딩(부피를 덜 줄이는 라플라시안). 매장 마네킹처럼 매끈하게 */
function taubin(P, nb, w, iterations) {
  const tmp = new Float64Array(P.length);
  const step = (lambda) => {
    tmp.set(P);
    for (let i = 0; i < nb.length; i++) {
      if (!w[i]) continue;
      const ns = nb[i];
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (const j of ns) s += tmp[j * 3 + k];
        P[i * 3 + k] = tmp[i * 3 + k] + w[i] * lambda * (s / ns.length - tmp[i * 3 + k]);
      }
    }
  };
  for (let it = 0; it < iterations; it++) { step(0.55); step(-0.58); }
}

// ───────── 좌우 대칭 ─────────

/**
 * 좌우 짝 정점 번호. ① 거울 위치에 거의 같은 점이 있으면 짝(몸통·다리·머리)
 * ② 나머지(자세가 좌우 다른 손 등)는 이미 짝이 정해진 이웃들의 짝과 모두 이웃인 정점으로 퍼뜨림(토폴로지 대칭)
 */
function symmetryPairs(P, n, faces) {
  const pair = new Int32Array(n).fill(-1);
  const cell = 0.5;
  const key = (x, y, z) => `${Math.round(x / cell)},${Math.round(y / cell)},${Math.round(z / cell)}`;
  const grid = new Map();
  for (let i = 0; i < n; i++) {
    const k = key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    (grid.get(k) ?? grid.set(k, []).get(k)).push(i);
  }
  const nearest = (x, y, z) => {
    let best = -1, bd = Infinity;
    const cx = Math.round(x / cell), cy = Math.round(y / cell), cz = Math.round(z / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      for (const j of grid.get(`${cx + a},${cy + b},${cz + c}`) ?? []) {
        const d = Math.hypot(P[j * 3] - x, P[j * 3 + 1] - y, P[j * 3 + 2] - z);
        if (d < bd) { bd = d; best = j; }
      }
    }
    return [best, bd];
  };
  for (let i = 0; i < n; i++) {
    const [j, d] = nearest(-P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    if (j >= 0 && d < 0.02) pair[i] = j;
  }
  for (let i = 0; i < n; i++) if (pair[i] >= 0 && pair[pair[i]] !== i) pair[i] = -1;
  // 면 단위로 퍼뜨리기: 짝이 정해진 모서리 a→b가 있는 면 [a,b,c,d]는 거울 쪽에서 b'→a' 순서인 면 [b',a',d',c']
  const dir = new Map();
  faces.forEach((f, fi) => f.forEach((v, k) => dir.set(`${v},${f[(k + 1) % f.length]}`, [fi, k])));
  for (let pass = 0; pass < 500; pass++) {
    let changed = 0;
    for (const f of faces) {
      const m = f.length;
      for (let k = 0; k < m; k++) {
        const a = f[k], b = f[(k + 1) % m];
        if (pair[a] < 0 || pair[b] < 0) continue;
        if (f.every((v) => pair[v] >= 0)) break;
        const hit = dir.get(`${pair[b]},${pair[a]}`);
        if (!hit) continue;
        const g = faces[hit[0]];
        if (g.length !== m) continue;
        // f: a(k), b(k+1), 그다음 f[k+2].. / g: b'(j), a'(j+1), 그다음 g[j+2]..은 f를 거꾸로 돈 순서
        for (let t = 2; t < m; t++) {
          const v = f[(k + t) % m];                // f에서 b 다음부터 앞으로
          const w = g[(hit[1] + m - (t - 1)) % m];  // g에서 b' 앞쪽으로(거꾸로)
          if (pair[v] < 0 && pair[w] < 0) { pair[v] = w; pair[w] = v; changed++; }
          else if (pair[v] < 0 && w === v) { pair[v] = v; changed++; }
        }
        break;
      }
    }
    if (!changed) break;
  }
  const missing = pair.reduce((s, v) => s + (v < 0 ? 1 : 0), 0);
  if (missing) throw new BuildError(`좌우 대칭 짝을 찾지 못한 정점 ${missing}개`);
  return pair;
}

/** 기준 쪽(master) 절반을 거울로 반대쪽에 복사(가운데 정점은 x=0) */
function symmetrize(P, pair, master) {
  for (let i = 0; i < pair.length; i++) {
    const j = pair[i];
    if (j === i) P[i * 3] = 0;
    else if (master[i]) { P[j * 3] = -P[i * 3]; P[j * 3 + 1] = P[i * 3 + 1]; P[j * 3 + 2] = P[i * 3 + 2]; }
  }
}

// ───────── 기준점(정점 번호) ─────────

function heightOf(P) {
  let max = -Infinity;
  for (let i = 1; i < P.length; i += 3) max = Math.max(max, P[i]);
  return max;
}

/** 조건을 만족하는 정점 중 score가 가장 큰 것 */
function argBest(P, n, filter, score) {
  let best = -1, bs = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    if (!filter(x, y, z)) continue;
    const s = score(x, y, z);
    if (s > bs) { bs = s; best = i; }
  }
  if (best < 0) throw new BuildError('기준점을 찾지 못함');
  return best;
}

function mirrorIndex(P, n, i) {
  const x = -P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
  return argBest(P, n, () => true, (xx, yy, zz) => -Math.hypot(xx - x, yy - y, zz - z));
}

/**
 * 성별 base 메시에서 기준점 정점 번호 찾기. 토폴로지가 같으므로 정점 번호는 morph 후에도 같은 부위를 가리킴.
 * nipple은 여성 가슴 꼭짓점(가장 앞)에서 찾아 남녀 공통으로 씀(같은 토폴로지).
 */
function findLandmarks(P, n, gender, nippleR) {
  const H = heightOf(P);
  const center = (x) => Math.abs(x) < 0.05;
  // 사타구니: 다리 사이 가운데 가장 낮은 점
  const crotch = argBest(P, n, (x, y) => center(x) && y > 0.35 * H && y < 0.6 * H, (x, y) => -y);
  // 배꼽: 배 가운데선에서 위아래 이웃보다 가장 깊이 들어간 점
  const front = [];
  for (let i = 0; i < n; i++) if (center(P[i * 3]) && P[i * 3 + 2] > 0) front.push(i);
  front.sort((a, b) => P[a * 3 + 1] - P[b * 3 + 1]);
  let navel = -1, deep = -Infinity;
  for (let k = 2; k < front.length - 2; k++) {
    const i = front[k], y = P[i * 3 + 1];
    if (y < 0.54 * H || y > 0.67 * H) continue;
    const zz = (j) => P[front[j] * 3 + 2];
    const dip = (zz(k - 2) + zz(k + 2)) / 2 - zz(k);
    if (dip > deep) { deep = dip; navel = i; }
  }
  // 턱 끝: 얼굴 앞 윤곽에서 앞으로 나온(코끝 −2.5cm 이내) 점 중 가장 낮은 점
  let faceZ = -Infinity;
  for (const i of front) if (P[i * 3 + 1] > 0.82 * H && P[i * 3 + 1] < 0.95 * H) faceZ = Math.max(faceZ, P[i * 3 + 2]);
  const chin = argBest(P, n, (x, y, z) => center(x) && z > 0 && y > 0.8 * H && y < 0.93 * H && z > faceZ - 2.5, (x, y) => -y);
  // 목뒤점(경추 7번): 기존 2D/SDF 마네킹과 같은 비율(턱 끝 − 0.025H) 높이의 뒤 가운데선
  const c7y = P[chin * 3 + 1] - 0.025 * H;
  // 뒤 표면(가장 뒤쪽 z): 입속 정점이 뽑히지 않게 높이 ±1.2cm 안에서 가장 뒤
  const c7 = argBest(P, n, (x, y, z) => center(x) && z < 0 && Math.abs(y - c7y) < 1.2, (x, y, z) => -z);
  // 허리선: 표준 체형(기본 키)에서 목뒤점 − 상체길이 높이가 되도록(치수 표 정의에 맞춘 높이)
  const g = axes.genders[gender];
  const waistY = P[c7 * 3 + 1] - g.base.torsoLength * (H / g.referenceHeight);
  const waist = argBest(P, n, (x, y, z) => center(x) && z > 0 && y > 0.45 * H && y < 0.75 * H, (x, y) => -Math.abs(y - waistY));
  const nippleL = mirrorIndex(P, n, nippleR);
  // 허리둘레 높이(자연 허리): 젖꼭지 아래 ~ 배꼽 아래 사이에서 몸통 단면(팔 제외, 볼록 껍질) 둘레가 가장 작은 곳
  return { crotch, navel, chin, c7, waist, nippleR, nippleL };
}

function waistGirthIndex(P, n, seg, tris, L) {
  const torso = [];
  for (let t = 0; t < tris.length; t += 3) if (!seg[tris[t]] && !seg[tris[t + 1]] && !seg[tris[t + 2]]) torso.push(tris[t], tris[t + 1], tris[t + 2]);
  const yN = P[L.nippleR * 3 + 1], yB = P[L.navel * 3 + 1];
  let best = Infinity, by = yB;
  for (let y = yB - 3; y <= yN - 0.35 * (yN - yB); y += 0.5) {
    const per = hullPerimeter(convexHull(slicePoints(P, torso, y)));
    if (per < best) { best = per; by = y; }
  }
  const center = (x) => Math.abs(x) < 0.05;
  return argBest(P, n, (x, y, z) => center(x) && z > 0, (x, y) => -Math.abs(y - by));
}

/**
 * 팔 나누기: 손가락 끝에서 표면을 따라 잰 거리(측지선)가 T보다 가까운 정점 = 팔.
 * T는 고리(같은 거리 정점 띠)가 팔을 벗어나 몸통까지 커지기 직전 거리(겨드랑이 높이).
 * 몸통과 겹쳐 있어도(팔을 내린 자세) 표면을 따라서는 멀기 때문에 섞이지 않음.
 */
function segmentArms(P, n, nb, faces) {
  const H = heightOf(P);
  const seg = new Uint8Array(n);
  const armW = new Float32Array(n);
  const rings = {};
  let T = 0;
  for (const [side, label] of [[1, 1], [-1, 2]]) {
    const tip = argBest(P, n, (x, y) => y > 0.3 * H && y < 0.62 * H, (x) => x * side);
    const d = geodesic(P, nb, tip);
    // 고리 정점 수(경계를 가로지르는 모서리 수)
    const ringCount = (th) => {
      let c = 0;
      for (let a = 0; a < n; a++) for (const b of nb[a]) if (a < b && (d[a] - th) * (d[b] - th) < 0) c++;
      return c;
    };
    const counts = [];
    for (let th = 30; th <= 110; th++) counts.push([th, ringCount(th)]);
    const baseline = counts.filter(([th]) => th >= 40 && th <= 52).map((c) => c[1]).sort((a, b) => a - b)[6];
    const jump = counts.find(([th, c]) => th > 52 && c > baseline * 1.25);
    if (!jump) throw new BuildError('팔과 몸통 경계를 찾지 못함');
    T = jump[0] - 1;
    for (let i = 0; i < n; i++) {
      if (d[i] < T) seg[i] = label;
      // 어깨 쪽 10cm는 부드럽게(팔을 벌릴 때 겨드랑이가 찢어지지 않게)
      armW[i] = Math.max(armW[i], d[i] < T ? smoothstep(T, T - 10, d[i]) : 0);
    }
    // 팔 중심선용 고리(정점 번호): 겨드랑이부터 손목 아래까지 2.5cm 간격
    const list = [];
    for (let th = T - 1.5; th > 6; th -= 2.5) {
      const vs = [];
      for (let i = 0; i < n; i++) if (Math.abs(d[i] - th) < 0.9) vs.push(i);
      if (vs.length >= 6) list.push({ d: Math.round((T - th) * 10) / 10, v: vs });
    }
    // 손목: 손 쪽 절반에서 고리 반지름이 가장 작은 곳
    const radius = (vs) => {
      const c = [0, 0, 0];
      for (const i of vs) for (let k = 0; k < 3; k++) c[k] += P[i * 3 + k] / vs.length;
      return Math.max(...vs.map((i) => Math.hypot(P[i * 3] - c[0], P[i * 3 + 2] - c[2])));
    };
    let wrist = null;
    for (const r of list) if (r.d > T * 0.55 && r.d < T * 0.85 && (!wrist || radius(r.v) < radius(wrist.v))) wrist = r;
    rings[side > 0 ? 'right' : 'left'] = { tip, threshold: T, wristD: wrist.d, rings: list };
  }
  // 겨드랑이: 팔 경계(팔 정점과 붙은 몸 정점) 중 가장 낮은 점
  const armpit = {};
  for (const [side, label] of [[1, 1], [-1, 2]]) {
    let best = -1;
    for (let i = 0; i < n; i++) {
      if (seg[i] !== 0) continue;
      let touches = false;
      for (const j of nb[i]) if (seg[j] === label) { touches = true; break; }
      if (touches && (best < 0 || P[i * 3 + 1] < P[best * 3 + 1])) best = i;
    }
    armpit[side > 0 ? 'armpitR' : 'armpitL'] = best;
  }
  return { seg, armW, rings, armpit };
}

// ───────── GLB 쓰기 ─────────

function triangulate(P, faces) {
  const out = [];
  for (const f of faces) {
    if (f.length === 3) { out.push(...f); continue; }
    if (f.length === 4) {
      // 짧은 대각선으로 나눔(곡면이 덜 꺾임)
      const [a, b, c, d] = f;
      if (len3(P, a, c) <= len3(P, b, d)) out.push(a, b, c, a, c, d);
      else out.push(a, b, d, b, c, d);
      continue;
    }
    for (let i = 1; i < f.length - 1; i++) out.push(f[0], f[i], f[i + 1]);
  }
  return out;
}

async function writeGlb(path, { base, targets, indices, seg, armW, extras }) {
  const doc = new Document();
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const buffer = doc.createBuffer();
  const acc = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', acc('VEC3', Float32Array.from(base)))
    .setAttribute('_SEG', acc('SCALAR', seg))
    .setAttribute('_ARMW', acc('SCALAR', Uint8Array.from(armW, (w) => Math.round(w * 255)), true))
    .setIndices(acc('SCALAR', base.length / 3 < 65536 ? Uint16Array.from(indices) : Uint32Array.from(indices)));
  for (const name of TARGETS) prim.addTarget(doc.createPrimitiveTarget(name).setAttribute('POSITION', acc('VEC3', Float32Array.from(targets[name]))));
  const mesh = doc.createMesh('mannequin').addPrimitive(prim).setExtras({ targetNames: TARGETS });
  const node = doc.createNode('mannequin').setMesh(mesh);
  doc.createScene('scene').addChild(node).setExtras(extras);
  doc.getRoot().getAsset().copyright = 'MakeHuman 1.3.0 base mesh (CC0)';
  // meshopt()는 정점 순서를 바꾸므로(기준점 번호가 깨짐) 양자화만 하고 압축은 쓰기 단계에서 확장으로 적용
  await doc.transform(quantize({ quantizePosition: 14, pattern: /^POSITION$/ }));
  const io = new NodeIO().registerExtensions([KHRMeshQuantization, EXTMeshoptCompression]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  writeFileSync(path, await io.writeBinary(doc));
}

// ───────── 실행 ─────────

async function main() {
  await MeshoptEncoder.ready;
  if (!existsSync(SRC)) throw new BuildError(`OBJ 폴더가 없음: ${SRC}`);
  mkdirSync(OUT, { recursive: true });
  const loaded = Object.fromEntries(GENDERS.map((g) => [g, loadGender(g)]));
  // 두 성별 토폴로지가 같으면 여성 가슴 꼭짓점 번호를 남녀 공통 nipple로 씀
  const same = loaded.male.n === loaded.female.n && loaded.male.faces.every((f, k) => f.every((x, j) => x === loaded.female.faces[k][j]));
  const nippleOf = (P, n) => {
    const H = heightOf(P);
    return argBest(P, n, (x, y) => x > 3 && x < 16 && y > 0.65 * H && y < 0.8 * H, (x, y, z) => z);
  };

  // 좌우 대칭 자세로: 손이 몸에서 더 떨어진 오른쪽(+x)을 기준으로(옷도 좌우 거울로 만들기 때문)
  const ref = loaded.male;
  const pair = symmetryPairs(ref.shapes[0], ref.n, ref.faces);
  const master = Uint8Array.from({ length: ref.n }, (_, i) => (ref.shapes[0][i * 3] > 0 && pair[i] !== i ? 1 : 0));
  for (const g of GENDERS) {
    if (g !== 'male' && !same) continue;
    for (const P of loaded[g].shapes) symmetrize(P, pair, master);
  }
  const sharedNipple = same ? nippleOf(loaded.female.shapes[0], loaded.female.n) : null;
  let armsShared = null;
  for (const gender of GENDERS) {
    const { shapes, faces, n, dropped } = loaded[gender];
    const nb = neighbors(n, faces);
    const P0 = shapes[0];
    const H0 = heightOf(P0);
    // 매끈하게: 생식기 부위(사타구니 앞) + 젖꼭지. 모든 형태에 같은 가중치로 적용해 차이값도 일관되게
    const center = (x) => Math.abs(x) < 0.05;
    const crotch = argBest(P0, n, (x, y) => center(x) && y > 0.35 * H0 && y < 0.6 * H0, (x, y) => -y);
    const cy = P0[crotch * 3 + 1];
    const pubic = argBest(P0, n, (x, y, z) => center(x) && z > 0 && y > cy, (x, y) => -Math.abs(y - (cy + 0.045 * H0)));
    const a = [0, cy, P0[crotch * 3 + 2]], b = [0, P0[pubic * 3 + 1], P0[pubic * 3 + 2]];
    const R = 6.0 * (H0 / 165);
    const nipR = sharedNipple ?? nippleOf(P0, n);
    const nipL = mirrorIndex(P0, n, nipR);
    const wCrotch = new Float64Array(n), wNip = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = [P0[i * 3], P0[i * 3 + 1], P0[i * 3 + 2]];
      // 선분 a-b까지 거리
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
      const dc = Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t, p[2] - a[2] - ab[2] * t);
      wCrotch[i] = smoothstep(R, R * 0.55, dc);
      const dn = Math.min(len3(P0, i, nipR), len3(P0, i, nipL));
      wNip[i] = smoothstep(2.6, 1.2, dn);
    }
    for (const P of shapes) { taubin(P, nb, wCrotch, 25); taubin(P, nb, wNip, 10); }

    const base = shapes[0];
    const indices = triangulate(base, faces);
    const L = findLandmarks(base, n, gender, nipR);
    // 팔 나누기는 남성 메시(좌우 대칭, 손이 몸에서 떨어져 있음)에서 한 번 하고 여성에도 같은 정점 번호로 씀
    // (토폴로지가 같으므로 같은 해부학 부위). 여성 자세는 손이 엉덩이에 가까워 손끝 찾기가 불안정함
    if (!armsShared || !same) armsShared = segmentArms(base, n, nb, faces);
    const arms = armsShared;
    const targets = {};
    TARGETS.forEach((name, j) => {
      const S = shapes[j + 1];
      const d = new Float64Array(n * 3);
      for (let i = 0; i < n * 3; i++) d[i] = S[i] - base[i];
      targets[name] = d;
    });
    const extras = {
      source: 'MakeHuman 1.3.0 (CC0), Standing02, cm',
      gender,
      height: Math.round(H0 * 100) / 100,
      landmarks: { ...L, ...arms.armpit, waistGirth: waistGirthIndex(base, n, arms.seg, indices, L) },
      arms: arms.rings,
    };
    const path = join(OUT, `${gender}.glb`);
    await writeGlb(path, { base, targets, indices, seg: arms.seg, armW: arms.armW, extras });

    // 확인: 다시 읽어서 원본과 비교(양자화 오차)
    const buf = readFileSync(path);
    const back = await readMannequinGlb(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    let errBase = 0, errT = 0;
    for (let i = 0; i < n * 3; i++) errBase = Math.max(errBase, Math.abs(back.base[i] - base[i]));
    for (const name of TARGETS) for (let i = 0; i < n * 3; i++) errT = Math.max(errT, Math.abs(back.targets[name][i] - targets[name][i]));
    if (errBase > 0.05 || errT > 0.05 || back.indices.length !== indices.length) throw new BuildError(`${gender}.glb 다시 읽기 오차가 큼 (base ${errBase}, target ${errT})`);
    const armCount = arms.seg.reduce((s, v) => s + (v ? 1 : 0), 0);
    console.log(
      `${gender}.glb  ${(statSync(path).size / 1024).toFixed(0)}KB  정점 ${n}, 삼각형 ${indices.length / 3}, morph ${TARGETS.length}개` +
        `  (팔 정점 ${armCount}, 경계 ${arms.rings.right.threshold}cm, 오차 ≤ ${Math.max(errBase, errT).toFixed(3)}cm)` +
        (dropped.length ? `  제외한 그룹: ${dropped.join(', ')}` : ''),
    );
  }
}

main().catch((e) => {
  console.error(e instanceof BuildError ? `중단: ${e.message}` : e);
  process.exit(1);
});
