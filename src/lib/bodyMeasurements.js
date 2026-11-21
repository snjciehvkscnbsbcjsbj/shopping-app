// 체형 선택(성별 + 키 + 6개 축 단계) → 기본 치수 계산. data/bodyAxes.json의 rules를 그대로 따름.
// 순수 함수: JSON 데이터를 인자로 받으므로 브라우저(Vite)와 node:test 양쪽에서 쓸 수 있음.

export const MEASUREMENT_KEYS = [
  'shoulderWidth',
  'chestCirc',
  'waistCirc',
  'armCirc',
  'armLength',
  'torsoLength',
  'chestDepth',
  'bellyDepth',
  'headRatio',
];

/** 기본 선택값: 첫 번째 성별(또는 지정 성별)의 기본 키 + 모든 축 기본 단계 */
export function defaultBodyInput(axesData, gender = Object.keys(axesData.genders)[0]) {
  const input = { gender, height: axesData.genders[gender].defaultHeight };
  for (const axis of axesData.axes) input[axis.id] = axis.default;
  return input;
}

function roundTo(value, digits) {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

export function clampMeasurement(axesData, key, value) {
  const [lo, hi] = axesData.rules.clamp[key];
  return Math.min(hi, Math.max(lo, value));
}

/**
 * @param {object} axesData  data/bodyAxes.json
 * @param {object} input     { gender, height, shoulderFrame, torsoDepth, bodyFat, muscleMass, headSize, torsoLength }
 * @returns {object}         { shoulderWidth, chestCirc, waistCirc, armCirc, armLength, torsoLength, chestDepth, bellyDepth, headRatio }
 */
export function computeMeasurements(axesData, input) {
  const gender = axesData.genders[input.gender];
  if (!gender) throw new Error(`알 수 없는 성별: ${input.gender}`);
  const { min, max } = axesData.height;
  const height = Math.min(max, Math.max(min, Number(input.height) || gender.defaultHeight));
  const scale = height / gender.referenceHeight;
  const { heightScaleExponent, rounding } = axesData.rules;

  const out = {};
  for (const [key, base] of Object.entries(gender.base)) {
    const kind = axesData.measurements[key].kind;
    out[key] = base * scale ** heightScaleExponent[kind];
  }

  for (const axis of axesData.axes) {
    const levelId = input[axis.id] ?? axis.default;
    const level = axis.levels.find((l) => l.id === levelId);
    if (!level) throw new Error(`축 ${axis.id}에 없는 단계: ${levelId}`);
    for (const [key, delta] of Object.entries(level.delta)) out[key] += delta;
  }

  for (const key of Object.keys(out)) {
    out[key] = roundTo(clampMeasurement(axesData, key, out[key]), rounding[key]);
  }
  return out;
}
