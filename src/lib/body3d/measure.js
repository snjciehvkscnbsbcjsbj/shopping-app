// 옷 몸판의 극좌표 단면 도구: 몸 중심에서 오른쪽 절반(정면 θ=0 ~ 뒤 θ=π)을 NA개 방향으로 나눠 반지름을 잼.
// (몸 자체의 치수 측정은 meshSection.js·mannequin.js)

/** 몸판 단면 각도 수(0 = 정면 ~ π = 뒤, 오른쪽 절반) */
export const NA = 25;
export const thetaOf = (i) => (i / (NA - 1)) * Math.PI;

/** 극좌표 단면(오른쪽 절반 각도 → 반지름)의 전체 둘레. 오목한 곳은 줄자처럼 건너뜀 */
export function polarPerimeter(rs) {
  let len = 0;
  for (let i = 1; i < NA; i++) {
    const a = thetaOf(i - 1), b = thetaOf(i);
    len += Math.hypot(rs[i] * Math.sin(b) - rs[i - 1] * Math.sin(a), rs[i] * Math.cos(b) - rs[i - 1] * Math.cos(a));
  }
  return len * 2;
}
