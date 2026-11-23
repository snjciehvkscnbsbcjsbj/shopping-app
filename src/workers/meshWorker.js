// 메시 생성 전용 Web Worker. 메인 스레드(화면)는 막지 않고 여기서 마네킹 맞춤·옷 SDF·Surface Nets를 돌림.
// 몸과 옷은 서로 다른 Worker 인스턴스에서 동시에 만들어짐(Mannequin3D의 useMeshWorker).
import { readMannequinGlb } from '../lib/body3d/glb.js';
import { prepareModel } from '../lib/body3d/mannequin.js';
import { BUILDERS, transferables } from '../lib/body3d/buildMeshes.js';

const models = new Map();
function loadModel(gender) {
  const g = gender === 'female' ? 'female' : 'male';
  if (!models.has(g)) {
    const url = `${import.meta.env.BASE_URL}models/${g}.glb`;
    models.set(
      g,
      fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(`${url} ${r.status}`);
          return r.arrayBuffer();
        })
        .then(readMannequinGlb)
        .then(prepareModel),
    );
  }
  return models.get(g);
}

self.onmessage = async (event) => {
  const { id, kind, payload } = event.data;
  try {
    const model = await loadModel(payload.shape?.gender);
    const t0 = performance.now();
    const build = BUILDERS[kind];
    if (!build) throw new Error(`알 수 없는 메시 종류: ${kind}`);
    const out = build(model, payload);
    const ms = performance.now() - t0;
    self.postMessage({ id, kind, ok: true, ms, mesh: out.mesh, meta: out.meta }, transferables(out.mesh));
  } catch (error) {
    self.postMessage({ id, kind, ok: false, error: String(error?.stack ?? error) });
  }
};
