// 핏 예측: 사용자 치수 × 상의 사이즈 실측 → 부위별 끼임/적당/여유 판정 + 한국어 설명.
// 순수 함수만 있음 (외부 API·DOM 없음).

/** 판정 결과 */
export const FIT = { TIGHT: 'tight', FIT: 'fit', LOOSE: 'loose' };
export const FIT_LABEL = { tight: '끼임', fit: '적당', loose: '여유' };

/**
 * 부위별 판정 기준 (cm). 각 부위의 diff를 계산해서
 *   diff < tight  → 끼임
 *   diff > loose  → 여유
 *   그 사이       → 적당
 *
 * - shoulder:     옷 어깨너비 − 몸 어깨너비
 * - chest:        옷 가슴둘레(가슴단면×2) − 몸 가슴둘레  (= 여유분)
 * - length:       옷 총장 − 권장 총장(상체길이 + IDEAL_LENGTH_OFFSET)
 * - sleeveLength: 실제 소매 끝 위치 − 권장 소매 끝 위치 (반팔/긴팔 따로)
 * - sleeveWidth:  옷 소매둘레(소매통×2) − 몸 팔둘레   (= 여유분)
 */
export const FIT_THRESHOLDS = {
  shoulder: { tight: -1, loose: 3 },
  chest: { tight: 6, loose: 16 },
  length: { tight: -4, loose: 5 },
  sleeveLength: { tight: -3, loose: 3 },
  sleeveWidth: { tight: 6, loose: 14 },
};

/** 권장 총장 = 상체길이(목뒤~허리) + 이 값. 엉덩이 중간쯤을 덮는 길이 */
export const IDEAL_LENGTH_OFFSET = 22;

/** 실제 소매 끝이 팔길이의 이 비율보다 짧으면 반팔로 봄 */
export const SHORT_SLEEVE_MAX_RATIO = 0.6;
/** 반팔 권장 소매 끝 위치 = 팔길이 × 이 비율 (위팔 중간쯤) */
export const SHORT_SLEEVE_IDEAL_RATIO = 0.38;
/** 긴팔 권장 소매 끝 위치 = 팔길이 + 이 값 (손목뼈를 살짝 덮음) */
export const LONG_SLEEVE_IDEAL_OFFSET = 1;

/** 원단 신축성만큼 둘레(가슴·소매통) '끼임' 기준을 낮춰 줌 (cm) */
export const STRETCH_ALLOWANCE = { none: 0, low: 1, medium: 3, high: 5 };

export const PART_LABEL = {
  shoulder: '어깨',
  chest: '가슴',
  length: '총장',
  sleeveLength: '소매길이',
  sleeveWidth: '소매통',
};
export const PART_ORDER = ['shoulder', 'chest', 'length', 'sleeveLength', 'sleeveWidth'];

/** 마네킹 옆 짧은 라벨. 길이 항목은 끼임/여유 대신 짧음/김으로 표시 */
export const FIT_TAG = {
  shoulder: { tight: '어깨 끼임', fit: '어깨 적당', loose: '어깨 여유' },
  chest: { tight: '가슴 끼임', fit: '가슴 적당', loose: '가슴 여유' },
  length: { tight: '총장 짧음', fit: '총장 적당', loose: '총장 김' },
  sleeveLength: { tight: '소매 짧음', fit: '소매길이 적당', loose: '소매 김' },
  sleeveWidth: { tight: '소매통 끼임', fit: '소매통 적당', loose: '소매통 여유' },
};

/**
 * 정도(severity, 0~1) 계산용 기준 폭 (cm). 판정 경계를 넘어선 cm ÷ 이 값.
 * 예) 가슴 여유가 경계(16)보다 10cm 더 크면 severity 1 → 주름이 가장 많고 진함.
 */
export const SEVERITY_SCALE = { shoulder: 5, chest: 10, length: 8, sleeveLength: 6, sleeveWidth: 8 };

export function classify(diff, { tight, loose }) {
  if (diff < tight) return FIT.TIGHT;
  if (diff > loose) return FIT.LOOSE;
  return FIT.FIT;
}

/**
 * 소매 끝이 몸 어깨 끝점에서 얼마나 내려오는지.
 * 옷 어깨가 몸보다 넓으면(드롭 숄더) 어깨 솔기가 팔 위로 내려온 만큼 소매가 길어지고, 좁으면 짧아짐.
 */
export function effectiveSleeveLength(bodyShoulderWidth, garment) {
  return garment.sleeveLength + (garment.shoulderWidth - bodyShoulderWidth) / 2;
}

export function isShortSleeve(body, garment) {
  return effectiveSleeveLength(body.shoulderWidth, garment) < body.armLength * SHORT_SLEEVE_MAX_RATIO;
}

const fmt = (n) => {
  const r = Math.round(Math.abs(n) * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

const MESSAGES = {
  shoulder: {
    tight: (d) => `어깨선이 몸보다 ${fmt(d)}cm 좁아 어깨가 끼고, 팔을 들 때 당길 수 있어요.`,
    fit: () => `어깨선이 어깨 끝에 잘 맞아요.`,
    loose: (d) => `어깨선이 ${fmt(d / 2)}cm 정도 팔 쪽으로 내려와 드롭 숄더처럼 보여요.`,
  },
  chest: {
    tight: (d) => (d < 0 ? `가슴둘레가 몸보다 ${fmt(d)}cm 작아 많이 끼어요.` : `가슴 여유가 ${fmt(d)}cm뿐이라 몸에 달라붙어요.`),
    fit: (d) => `가슴 여유가 ${fmt(d)}cm로 적당히 편해요.`,
    loose: (d) => `가슴 여유가 ${fmt(d)}cm로 넉넉해 오버핏으로 떨어져요.`,
  },
  length: {
    tight: (d) => `권장 길이보다 ${fmt(d)}cm 짧아 허리선 근처에서 끝나요. 팔을 들면 배가 보일 수 있어요.`,
    fit: () => `엉덩이 중간쯤까지 내려오는 적당한 길이예요.`,
    loose: (d) => `권장 길이보다 ${fmt(d)}cm 길어 엉덩이를 덮어요.`,
  },
  sleeveLength: {
    tight: (d, short) =>
      short ? `반팔 소매가 ${fmt(d)}cm 짧아 어깨 쪽으로 올라가 보여요.` : `소매가 ${fmt(d)}cm 짧아 손목이 드러나요.`,
    fit: (_d, short) => (short ? `반팔 소매가 위팔 중간쯤에 적당히 떨어져요.` : `소매가 손목에 딱 맞아요.`),
    loose: (d, short) =>
      short ? `반팔 소매가 ${fmt(d)}cm 길어 팔꿈치 쪽으로 내려와요.` : `소매가 ${fmt(d)}cm 길어 손등을 덮어요.`,
  },
  sleeveWidth: {
    tight: (d) => (d < 0 ? `소매통이 팔보다 작아 팔이 꽉 껴요.` : `소매 여유가 ${fmt(d)}cm뿐이라 팔뚝에 붙어요.`),
    fit: (d) => `소매 여유가 ${fmt(d)}cm로 팔이 편해요.`,
    loose: (d) => `소매 여유가 ${fmt(d)}cm로 소매가 넓게 펄럭여요.`,
  },
};

/**
 * @param {object} body     사용자 치수 (computeMeasurements 결과 또는 사용자가 수정한 값)
 * @param {object} garment  상의 사이즈 실측 { shoulderWidth, chestHalf, totalLength, sleeveLength, sleeveWidth }
 * @param {object} [options] { stretch: 'none'|'low'|'medium'|'high', thresholds }
 * @returns {{ parts: Array<{part,label,status,statusLabel,diff,message}>, summary: string }}
 */
export function predictFit(body, garment, options = {}) {
  const thresholds = options.thresholds ?? FIT_THRESHOLDS;
  const allowance = STRETCH_ALLOWANCE[options.stretch] ?? 0;
  const loosen = (t) => ({ ...t, tight: t.tight - allowance });

  const short = isShortSleeve(body, garment);
  const effSleeve = effectiveSleeveLength(body.shoulderWidth, garment);
  const idealSleeve = short ? body.armLength * SHORT_SLEEVE_IDEAL_RATIO : body.armLength + LONG_SLEEVE_IDEAL_OFFSET;

  const diffs = {
    shoulder: [garment.shoulderWidth - body.shoulderWidth, thresholds.shoulder],
    chest: [garment.chestHalf * 2 - body.chestCirc, loosen(thresholds.chest)],
    length: [garment.totalLength - (body.torsoLength + IDEAL_LENGTH_OFFSET), thresholds.length],
    sleeveLength: [effSleeve - idealSleeve, thresholds.sleeveLength],
    sleeveWidth: [garment.sleeveWidth * 2 - body.armCirc, loosen(thresholds.sleeveWidth)],
  };

  const parts = PART_ORDER.map((part) => {
    const [diff, t] = diffs[part];
    const status = classify(diff, t);
    const label = PART_LABEL[part];
    const over = status === FIT.TIGHT ? t.tight - diff : status === FIT.LOOSE ? diff - t.loose : 0;
    return {
      part,
      label,
      status,
      statusLabel: FIT_LABEL[status],
      tag: FIT_TAG[part][status],
      // 경계를 막 넘은 경우도 주름이 보이도록 최소 0.15
      severity: status === FIT.FIT ? 0 : Math.min(1, Math.max(0.15, over / SEVERITY_SCALE[part])),
      diff: Math.round(diff * 10) / 10,
      message: `${label}: ${MESSAGES[part][status](diff, short)}`,
    };
  });

  return { parts, sleeveType: short ? 'short' : 'long', summary: summarize(parts) };
}

/** 마지막 글자에 받침이 있으면 withBatchim, 없으면 without (예: 가슴'이' / 소매'가') */
export function josa(word, withBatchim, without) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const hasBatchim = code >= 0 && code <= 11171 && code % 28 !== 0;
  return word + (hasBatchim ? withBatchim : without);
}

function summarize(parts) {
  const tight = parts.filter((p) => p.status === FIT.TIGHT).map((p) => p.label).join('·');
  const loose = parts.filter((p) => p.status === FIT.LOOSE).map((p) => p.label).join('·');
  if (!tight && !loose) return '전체적으로 잘 맞아요.';
  if (tight && loose) return `${josa(tight, '이', '가')} 끼고, ${loose}에 여유가 있어요.`;
  if (tight) return `${josa(tight, '이', '가')} 껴요.`;
  return `${loose}에 여유가 있어요.`;
}

const TOP_KEYS = ['shoulderWidth', 'chestHalf', 'totalLength', 'sleeveLength', 'sleeveWidth'];

/** 사이즈 실측이 핏 예측에 필요한 다섯 항목을 모두 갖췄는지 */
export function hasTopMeasurements(m) {
  return Boolean(m) && TOP_KEYS.every((k) => typeof m[k] === 'number' && Number.isFinite(m[k]));
}

/** 상품의 모든 사이즈에 대해 판정. 실측이 없거나 덜 채워진 사이즈는 건너뜀 */
export function predictAllSizes(body, product) {
  return product.sizes
    .filter((s) => hasTopMeasurements(s.measurements))
    .map((s) => ({ size: s.label, stock: s.stock, ...predictFit(body, s.measurements, { stretch: product.fabric?.stretch }) }));
}

/**
 * 추천 사이즈: 끼임이 가장 적은 사이즈 → 그다음 여유가 가장 적은 사이즈.
 * 끼임은 입기 불편하므로 여유보다 무겁게 침. 품절 사이즈는 다른 선택지가 있으면 뺌.
 */
export function recommendSize(body, product) {
  const results = predictAllSizes(body, product);
  if (!results.length) return null;
  const available = results.filter((r) => r.stock?.status !== 'out_of_stock');
  const pool = available.length ? available : results;
  const score = (r) =>
    r.parts.reduce((s, p) => s + (p.status === FIT.TIGHT ? 3 : p.status === FIT.LOOSE ? 1 : 0), 0);
  return pool.reduce((best, r) => (score(r) < score(best) ? r : best)).size;
}
