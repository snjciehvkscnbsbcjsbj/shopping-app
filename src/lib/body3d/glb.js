// 마네킹 GLB(public/models/*.glb) 읽기. three.js 없이 Worker·Node(테스트)에서 같이 씀.
// scripts/buildMannequin.js가 만든 파일 형식만 지원:
//   메시 1개 · 프리미티브 1개 · POSITION + morph target(POSITION 차이값) + _SEG/_ARMW(정점 라벨)
//   KHR_mesh_quantization(정수 양자화 → 노드 변환으로 복원) + EXT_meshopt_compression(버퍼 압축)
import { MeshoptDecoder } from 'meshoptimizer/meshopt_decoder.module.js';

const COMPONENT = {
  5120: [Int8Array, 127],
  5121: [Uint8Array, 255],
  5122: [Int16Array, 32767],
  5123: [Uint16Array, 65535],
  5125: [Uint32Array, 0],
  5126: [Float32Array, 0],
};
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function parseContainer(buffer) {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('GLB 파일이 아님');
  let off = 12;
  let json = null, bin = null;
  while (off < buffer.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const data = new Uint8Array(buffer, off + 8, len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  return { json, bin };
}

/** bufferView → 바이트(압축이면 풀어서) */
function viewBytes(json, bin, index, cache) {
  if (cache.has(index)) return cache.get(index);
  const bv = json.bufferViews[index];
  const ext = bv.extensions?.EXT_meshopt_compression;
  let out;
  if (ext) {
    const src = new Uint8Array(bin.buffer, bin.byteOffset + (ext.byteOffset ?? 0), ext.byteLength);
    out = new Uint8Array(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, ext.count, ext.byteStride, src, ext.mode, ext.filter ?? 'NONE');
  } else {
    out = new Uint8Array(bin.buffer, bin.byteOffset + (bv.byteOffset ?? 0), bv.byteLength);
  }
  cache.set(index, out);
  return out;
}

/** accessor → Float32Array(정규화 정수는 실수로) 또는 정수 배열(인덱스) */
function readAccessor(json, bin, index, cache, { asFloat = true } = {}) {
  const acc = json.accessors[index];
  if (acc.sparse) throw new Error('sparse accessor는 지원하지 않음');
  const [Type, max] = COMPONENT[acc.componentType];
  const comps = SIZE[acc.type];
  const bv = json.bufferViews[acc.bufferView];
  const bytes = viewBytes(json, bin, acc.bufferView, cache);
  const elem = Type.BYTES_PER_ELEMENT;
  const stride = bv.byteStride || bv.extensions?.EXT_meshopt_compression?.byteStride || comps * elem;
  // 정렬이 맞지 않을 수 있으므로 복사해서 읽음
  const copy = bytes.slice(acc.byteOffset ?? 0, (acc.byteOffset ?? 0) + stride * (acc.count - 1) + comps * elem);
  const dv = new DataView(copy.buffer);
  const get = {
    5120: (o) => dv.getInt8(o),
    5121: (o) => dv.getUint8(o),
    5122: (o) => dv.getInt16(o, true),
    5123: (o) => dv.getUint16(o, true),
    5125: (o) => dv.getUint32(o, true),
    5126: (o) => dv.getFloat32(o, true),
  }[acc.componentType];
  if (!asFloat) {
    const out = new Uint32Array(acc.count * comps);
    for (let i = 0; i < acc.count; i++) for (let c = 0; c < comps; c++) out[i * comps + c] = get(i * stride + c * elem);
    return out;
  }
  const out = new Float32Array(acc.count * comps);
  const norm = acc.normalized && max ? (v) => Math.max(v / max, -1) : (v) => v;
  for (let i = 0; i < acc.count; i++) for (let c = 0; c < comps; c++) out[i * comps + c] = norm(get(i * stride + c * elem));
  return out;
}

/** 메시를 가리키는 노드의 (부모까지 합친) 이동·배율. 양자화 복원용(회전은 쓰지 않음) */
function meshTransform(json) {
  const nodes = json.nodes ?? [];
  const parent = new Map();
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => parent.set(c, i)));
  let idx = nodes.findIndex((n) => n.mesh === 0);
  let t = [0, 0, 0], s = [1, 1, 1];
  while (idx >= 0 && idx !== undefined) {
    const n = nodes[idx];
    if (n.rotation && Math.abs(n.rotation[3]) < 0.999999) throw new Error('회전 노드는 지원하지 않음');
    const ns = n.scale ?? [1, 1, 1], nt = n.translation ?? [0, 0, 0];
    t = [t[0] * ns[0] + nt[0], t[1] * ns[1] + nt[1], t[2] * ns[2] + nt[2]];
    s = [s[0] * ns[0], s[1] * ns[1], s[2] * ns[2]];
    idx = parent.has(idx) ? parent.get(idx) : -1;
  }
  return { t, s };
}

/**
 * @returns {{ base: Float32Array, targets: Record<string, Float32Array>, indices: Uint32Array,
 *            seg: Uint8Array, armW: Float32Array, extras: object }}
 */
export async function readMannequinGlb(arrayBuffer) {
  await MeshoptDecoder.ready;
  const { json, bin } = parseContainer(arrayBuffer);
  const cache = new Map();
  const mesh = json.meshes[0];
  const prim = mesh.primitives[0];
  const { t, s } = meshTransform(json);
  const base = readAccessor(json, bin, prim.attributes.POSITION, cache);
  for (let i = 0; i < base.length; i += 3) for (let k = 0; k < 3; k++) base[i + k] = base[i + k] * s[k] + t[k];
  const names = mesh.extras?.targetNames ?? [];
  const targets = {};
  (prim.targets ?? []).forEach((tg, j) => {
    const d = readAccessor(json, bin, tg.POSITION, cache);
    for (let i = 0; i < d.length; i += 3) for (let k = 0; k < 3; k++) d[i + k] *= s[k];
    targets[names[j] ?? `target${j}`] = d;
  });
  const indices = readAccessor(json, bin, prim.indices, cache, { asFloat: false });
  const segF = readAccessor(json, bin, prim.attributes._SEG, cache, { asFloat: false });
  const seg = Uint8Array.from(segF);
  const armW = readAccessor(json, bin, prim.attributes._ARMW, cache);
  return { base, targets, indices, seg, armW, extras: { ...(json.scenes?.[0]?.extras ?? {}), ...(mesh.extras ?? {}) } };
}
