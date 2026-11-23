// 체형 프로필 → 치수·요약 한 줄. React·JSON import 없는 순수 함수라 노드 스크립트(npm run warm:demo)에서도 같은 값을 만듦.
import { defaultBodyInput, resolveBody } from '../bodyMeasurements.js';

/** 체형 입력 + 직접 수정값 → 치수 */
export function bodyFromProfileWith(axesData, profile) {
  const input = { ...defaultBodyInput(axesData, profile?.input?.gender ?? 'male'), ...(profile?.input ?? {}) };
  const height = Number(input.height) || axesData.genders[input.gender].defaultHeight;
  return resolveBody(axesData, { ...input, height }, profile?.overrides).body;
}

/** 체형 요약 한 줄 (예: "남성 · 178cm · 어깨 넓음 · 근육질"). AI 코디 추천 요청·캐시 키에도 들어감 */
export function profileSummaryWith(axesData, profile) {
  const input = profile?.input;
  if (!input) return '';
  const parts = [axesData.genders[input.gender]?.label ?? input.gender, `${input.height}cm`];
  for (const axis of axesData.axes) {
    const v = input[axis.id];
    if (v && v !== 'normal') {
      const level = axis.levels.find((l) => (l.id ?? l) === v);
      parts.push(`${axis.label ?? axis.id} ${level?.label ?? v}`);
    }
  }
  return parts.join(' · ');
}
