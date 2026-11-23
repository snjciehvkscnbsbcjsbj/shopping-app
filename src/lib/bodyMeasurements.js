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
  'hipCirc',
  'thighCirc',
  'inseam',
  'footLength',
];

/** 하의·신발 핏 예측에 쓰는 치수(상의 치수 표와 따로 묶어 보여 줌) */
export const LOWER_BODY_KEYS = ['hipCirc', 'thighCirc', 'inseam', 'footLength'];
export const FOOT_WIDTHS = ['narrow', 'normal', 'wide'];

/** 발볼 추정: 기본 단계, 체형 축에 따라 바뀜(예: 체지방 통통 → 넓음) */
export function estimateFootWidth(axesData, input) {
  const fw = axesData.footWidth;
  if (!fw) return 'normal';
  for (const [axisId, map] of Object.entries(fw.byAxis ?? {})) {
    const v = map[input?.[axisId]];
    if (v) return v;
  }
  return fw.default;
}

/**
 * 최종 치수 = 추정값(computeMeasurements) + 사용자가 직접 넣은 값(overrides, 문자열).
 * 숫자는 범위 안으로 자르고, 발볼(footWidth)은 단계 이름만 받음.
 * @returns { body, source: { key: 'estimated' | 'manual' } }
 */
export function resolveBody(axesData, input, overrides = {}) {
  const body = computeMeasurements(axesData, input);
  body.footWidth = estimateFootWidth(axesData, input);
  const source = Object.fromEntries(Object.keys(body).map((k) => [k, 'estimated']));
  for (const [key, raw] of Object.entries(overrides ?? {})) {
    if (key === 'footWidth') {
      if (FOOT_WIDTHS.includes(raw)) {
        body.footWidth = raw;
        source.footWidth = 'manual';
      }
      continue;
    }
    if (!axesData.rules.clamp[key]) continue;
    const n = Number(raw);
    if (raw === '' || raw == null || !Number.isFinite(n)) continue;
    body[key] = clampMeasurement(axesData, key, n);
    source[key] = 'manual';
  }
  return { body, source };
}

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
