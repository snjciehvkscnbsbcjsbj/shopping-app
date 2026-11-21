// 메시 생성 전용 Web Worker. 메인 스레드(화면)는 막지 않고 여기서 SDF 샘플링·Surface Nets를 돌림.
// 몸과 옷은 서로 다른 Worker 인스턴스에서 동시에 만들어짐(Mannequin3D의 useMeshWorker).
import { buildBodyMesh, buildGarmentMesh, transferables } from '../lib/body3d/buildMeshes.js';

self.onmessage = (event) => {
  const { id, kind, payload } = event.data;
  try {
    const t0 = performance.now();
    const out = kind === 'body' ? buildBodyMesh(payload) : buildGarmentMesh(payload);
    const ms = performance.now() - t0;
    self.postMessage({ id, kind, ok: true, ms, mesh: out.mesh, meta: out.meta }, transferables(out.mesh));
  } catch (error) {
    self.postMessage({ id, kind, ok: false, error: String(error?.stack ?? error) });
  }
};
