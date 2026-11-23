// 핏 예측: 사용자 치수 × 상의 사이즈 실측 → 부위별 끼임/적당/여유 판정 + 한국어 설명.
// 순수 함수만 있음 (외부 API·DOM 없음).

/** 판정 결과 */
export const FIT = { TIGHT: 'tight', FIT: 'fit', LOOSE: 'loose', UNKNOWN: 'unknown' };
export const FIT_LABEL = { tight: '끼임', fit: '적당', loose: '여유', unknown: '정보 없음' };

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
  sleeveWidth: { tight: '소매통 끼임', fit: '소매통 적당', loose: '소매통 여유', unknown: '소매통 정보 없음' },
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
    sleeveWidth: [isNum(garment.sleeveWidth) ? garment.sleeveWidth * 2 - body.armCirc : null, loosen(thresholds.sleeveWidth)],
  };

  const parts = PART_ORDER.map((part) => {
    const [diff, t] = diffs[part];
    if (diff == null) {
      // 실측표에 없는 항목(주로 소매통): 판정하지 않고 '정보 없음'
      return {
        part,
        label: PART_LABEL[part],
        status: FIT.UNKNOWN,
        statusLabel: FIT_LABEL.unknown,
        tag: FIT_TAG[part].unknown ?? `${PART_LABEL[part]} 정보 없음`,
        severity: 0,
        diff: null,
        message: `${PART_LABEL[part]}: 실측표에 ${PART_LABEL[part]} 값이 없어 판정하지 않았어요.`,
      };
    }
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

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** 핏 예측에 꼭 필요한 네 항목. 소매통은 없으면 '정보 없음'으로 판정하고 3D는 추정값으로 그림 */
const REQUIRED_TOP_KEYS = ['shoulderWidth', 'chestHalf', 'totalLength', 'sleeveLength'];

/** 사이즈 실측이 핏 예측에 필요한 네 항목(어깨·가슴단면·총장·소매길이)을 갖췄는지 */
export function hasTopMeasurements(m) {
  return Boolean(m) && REQUIRED_TOP_KEYS.every((k) => isNum(m[k]));
}

/** 가슴단면 대비 소매통 비율 (핏 타입별). 일반 티셔츠·맨투맨 실측표 평균에 맞춘 대략값 */
export const SLEEVE_WIDTH_RATIO = { slim: 0.33, regular: 0.36, 'semi-over': 0.38, oversized: 0.4 };

/** 소매통 추정(cm, 단면): 가슴단면 × 핏 타입 비율. 3D 옷 그리기용이며 핏 판정에는 쓰지 않음 */
export function estimateSleeveWidth(chestHalf, fitType = 'regular') {
  if (!isNum(chestHalf)) return null;
  const ratio = SLEEVE_WIDTH_RATIO[fitType] ?? SLEEVE_WIDTH_RATIO.regular;
  return Math.round(chestHalf * ratio * 10) / 10;
}

/** 3D 옷에 넘길 실측: 소매통이 없으면 추정값을 채우고 sleeveWidthEstimated 표시 */
export function garmentForDrawing(m, fitType) {
  if (!hasTopMeasurements(m)) return undefined;
  if (isNum(m.sleeveWidth)) return m;
  return { ...m, sleeveWidth: estimateSleeveWidth(m.chestHalf, fitType), sleeveWidthEstimated: true };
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

// ───────── 하의 핏 예측 ─────────
//  - waist:  옷 허리둘레(허리단면×2) − 몸 허리둘레
//  - hip:    옷 엉덩이둘레(엉덩이단면×2) − 몸 엉덩이둘레
//  - thigh:  옷 허벅지둘레(허벅지단면×2) − 몸 허벅지둘레
//  - length: 옷 안쪽 길이(총장 − 밑위) − 권장 안쪽 길이(긴바지: 인심 − 4 = 복숭아뼈 아래 / 반바지: 무릎 / 7부: 종아리 아래)
//  - rise:   옷 밑위 − 몸 밑위(인심 × 0.34로 추정)
// 와이드(oversized)·세미오버는 엉덩이·허벅지 여유를 디자인으로 보고 '여유' 경계를 넓힘.
// 긴바지가 길기만 하면 '기장 수선 추천'으로 표시하고 추천 사이즈 계산에서는 작게 감점.

export const BOTTOM_PART_ORDER = ['waist', 'hip', 'thigh', 'length', 'rise'];
export const BOTTOM_PART_LABEL = { waist: '허리', hip: '엉덩이', thigh: '허벅지', length: '총장', rise: '밑위' };
export const BOTTOM_THRESHOLDS = {
  waist: { tight: -1, loose: 6 },
  hip: { tight: 0, loose: 12 },
  thigh: { tight: 0, loose: 12 },
  rise: { tight: -3, loose: 4 },
};
/** 핏 타입별 엉덩이·허벅지 '여유' 경계 추가(cm, 둘레) */
export const BOTTOM_FIT_EXTRA = { slim: 0, regular: 0, 'semi-over': 4, oversized: 8 };
/** 길이 기준: 긴바지 권장 안쪽 길이 = 인심 − 이 값(밑단이 복숭아뼈를 살짝 덮음) */
export const FULL_LENGTH_OFFSET = 4;
export const KNEE_RATIO = 0.364; // 가랑이 ~ 무릎 = 인심 × 이 값
export const CROPPED_RATIO = 0.81; // 7부 권장 안쪽 길이 = 인심 × 이 값(종아리 아래)
export const BODY_RISE_RATIO = 0.34; // 몸 밑위 ≈ 인심 × 이 값
export const LENGTH_LONG_PENALTY = 0.3;
/** 허리가 고무줄 밴드인 종류: 허리 끼임 경계를 8cm 낮춤 */
export const ELASTIC_WAIST = new Set(['Track Pants']);
const BOTTOM_SEVERITY = { waist: 6, hip: 10, thigh: 8, length: 8, rise: 5 };

export function bottomLengthKind(articleType) {
  if (articleType === 'Shorts') return 'shorts';
  if (articleType === 'Capris') return 'cropped';
  return 'full';
}

const BOTTOM_TAG = {
  waist: { tight: '허리 끼임', fit: '허리 적당', loose: '허리 여유', unknown: '허리 정보 없음' },
  hip: { tight: '엉덩이 끼임', fit: '엉덩이 적당', loose: '엉덩이 여유', unknown: '엉덩이 정보 없음' },
  thigh: { tight: '허벅지 끼임', fit: '허벅지 적당', loose: '허벅지 여유', unknown: '허벅지 정보 없음' },
  length: { tight: '기장 짧음', fit: '기장 적당', loose: '기장 수선 추천', unknown: '기장 정보 없음' },
  rise: { tight: '밑위 짧음', fit: '밑위 적당', loose: '밑위 김', unknown: '밑위 정보 없음' },
};
const SHORTS_LENGTH_TAG = { tight: '기장 짧음', fit: '무릎 위 적당', loose: '무릎 덮음', unknown: '기장 정보 없음' };

const BOTTOM_MESSAGES = {
  waist: {
    tight: (d) => `허리가 ${fmt(-d)}cm 작아 단추를 잠그기 빠듯해요.`,
    fit: (d) => `허리 여유가 ${fmt(d)}cm로 편하게 맞아요.`,
    loose: (d) => `허리가 ${fmt(d)}cm 커서 벨트가 필요해요.`,
  },
  hip: {
    tight: (d) => (d < 0 ? `엉덩이가 ${fmt(-d)}cm 작아 꽉 껴요.` : `엉덩이 여유가 ${fmt(d)}cm뿐이라 몸에 붙어요.`),
    fit: (d) => `엉덩이 여유가 ${fmt(d)}cm로 적당해요.`,
    loose: (d) => `엉덩이 여유가 ${fmt(d)}cm로 넉넉해요.`,
  },
  thigh: {
    tight: (d) => (d < 0 ? `허벅지가 ${fmt(-d)}cm 작아 앉을 때 당겨요.` : `허벅지 여유가 ${fmt(d)}cm뿐이라 딱 붙어요.`),
    fit: (d) => `허벅지 여유가 ${fmt(d)}cm로 편해요.`,
    loose: (d) => `허벅지 여유가 ${fmt(d)}cm로 통이 넓어요.`,
  },
  length: {
    tight: (d) => `권장 길이보다 ${fmt(-d)}cm 짧아 발목이 드러나요.`,
    fit: () => `밑단이 복숭아뼈 근처에 떨어지는 적당한 길이예요.`,
    loose: (d) => `권장 길이보다 ${fmt(d)}cm 길어 밑단이 접혀요. 기장 수선을 추천해요.`,
  },
  shortsLength: {
    tight: (d) => `무릎보다 ${fmt(-d)}cm 위에서 끝나는 짧은 기장이에요.`,
    fit: (d) => `무릎 위 ${fmt(-d)}cm쯤에서 끝나는 적당한 기장이에요.`,
    loose: (d) => (d >= 0 ? `무릎을 ${fmt(d)}cm 덮는 긴 기장이에요.` : `무릎 바로 위까지 내려오는 긴 기장이에요.`),
  },
  croppedLength: {
    tight: (d) => `종아리 아래 기준보다 ${fmt(-d)}cm 짧아요.`,
    fit: () => `종아리 아래에서 끝나는 7부 기장이에요.`,
    loose: (d) => `7부 기준보다 ${fmt(d)}cm 길어 발목 근처까지 내려와요.`,
  },
  rise: {
    tight: (d) => `밑위가 ${fmt(-d)}cm 짧아 골반에 걸쳐 입게 돼요.`,
    fit: () => `밑위가 몸에 맞아요.`,
    loose: (d) => `밑위가 ${fmt(d)}cm 길어 허리 위로 올라와요.`,
  },
};

/** 하의 핏 예측에 꼭 필요한 항목: 허리단면·총장 (나머지는 없으면 '정보 없음') */
export function hasBottomMeasurements(m) {
  return Boolean(m) && isNum(m.waistHalf) && isNum(m.totalLength);
}

/**
 * @param body    치수 { waistCirc, hipCirc, thighCirc, inseam }
 * @param garment 하의 사이즈 실측 { waistHalf, hipHalf, thighHalf, rise, hemHalf, totalLength }
 * @param options { articleType, fitType, stretch }
 */
export function predictBottomFit(body, garment, options = {}) {
  const allowance = STRETCH_ALLOWANCE[options.stretch] ?? 0;
  const extra = BOTTOM_FIT_EXTRA[options.fitType] ?? 0;
  const kind = bottomLengthKind(options.articleType);
  const inseam = body.inseam;
  const bodyRise = isNum(inseam) ? inseam * BODY_RISE_RATIO : null;
  const rise = isNum(garment.rise) ? garment.rise : null;
  const gInseam = isNum(garment.totalLength) && rise != null ? garment.totalLength - rise : isNum(garment.totalLength) ? garment.totalLength - (bodyRise ?? 26) : null;

  let lengthDiff = null;
  let lengthT = { tight: -5, loose: 2 };
  if (gInseam != null && isNum(inseam)) {
    if (kind === 'shorts') {
      lengthDiff = gInseam - inseam * KNEE_RATIO; // 음수 = 무릎 위
      lengthT = { tight: -22, loose: -2 };
    } else if (kind === 'cropped') {
      lengthDiff = gInseam - inseam * CROPPED_RATIO;
      lengthT = { tight: -6, loose: 6 };
    } else {
      lengthDiff = gInseam - (inseam - FULL_LENGTH_OFFSET);
    }
  }
  const circ = (half, bodyCirc) => (isNum(half) && isNum(bodyCirc) ? half * 2 - bodyCirc : null);
  const diffs = {
    // 트레이닝 팬츠는 허리 밴드가 고무줄이라 작아도 늘어남
    waist: [circ(garment.waistHalf, body.waistCirc), { ...BOTTOM_THRESHOLDS.waist, tight: BOTTOM_THRESHOLDS.waist.tight - allowance - (ELASTIC_WAIST.has(options.articleType) ? 8 : 0) }],
    hip: [circ(garment.hipHalf, body.hipCirc), { tight: BOTTOM_THRESHOLDS.hip.tight - allowance, loose: BOTTOM_THRESHOLDS.hip.loose + extra }],
    thigh: [circ(garment.thighHalf, body.thighCirc), { tight: BOTTOM_THRESHOLDS.thigh.tight - allowance, loose: BOTTOM_THRESHOLDS.thigh.loose + extra }],
    length: [lengthDiff, lengthT],
    rise: [rise != null && bodyRise != null ? rise - bodyRise : null, BOTTOM_THRESHOLDS.rise],
  };

  const parts = BOTTOM_PART_ORDER.map((part) => {
    const [diff, t] = diffs[part];
    const label = BOTTOM_PART_LABEL[part];
    const tags = part === 'length' && kind === 'shorts' ? SHORTS_LENGTH_TAG : BOTTOM_TAG[part];
    if (diff == null) {
      return { part, label, status: FIT.UNKNOWN, statusLabel: FIT_LABEL.unknown, tag: tags.unknown, severity: 0, diff: null, message: `${label}: 실측표에 값이 없어 판정하지 않았어요.` };
    }
    const status = classify(diff, t);
    const over = status === FIT.TIGHT ? t.tight - diff : status === FIT.LOOSE ? diff - t.loose : 0;
    const msgs = part === 'length' && kind === 'shorts' ? BOTTOM_MESSAGES.shortsLength : part === 'length' && kind === 'cropped' ? BOTTOM_MESSAGES.croppedLength : BOTTOM_MESSAGES[part];
    // 긴바지 기장이 길기만 한 것은 '수선'으로 표시(끼임/여유가 아님)
    const statusLabel = part === 'length' && kind === 'full' && status === FIT.LOOSE ? '수선' : part === 'length' && status === FIT.TIGHT ? '짧음' : FIT_LABEL[status];
    return {
      part,
      label,
      status,
      statusLabel,
      tag: tags[status],
      severity: status === FIT.FIT ? 0 : Math.min(1, Math.max(0.15, over / BOTTOM_SEVERITY[part])),
      diff: Math.round(diff * 10) / 10,
      message: `${label}: ${msgs[status](diff)}`,
    };
  });
  // 기장이 길기만 한 것은 여유가 아니라 수선 안내로
  const alter = parts.find((p) => p.part === 'length' && p.statusLabel === '수선');
  const base = summarize(alter ? parts.filter((p) => p !== alter) : parts);
  const summary = alter ? (base === '전체적으로 잘 맞아요.' ? '잘 맞아요. 기장 수선을 추천해요.' : `${base} 기장 수선도 추천해요.`) : base;
  return { parts, lengthKind: kind, summary };
}

/** 하의 판정 점수(작을수록 잘 맞음). 기장이 길기만 하면 작게 감점 */
export function bottomScore(parts) {
  return parts.reduce((s, p) => {
    if (p.status === FIT.TIGHT) return s + 3;
    if (p.status === FIT.LOOSE) return s + (p.part === 'length' ? LENGTH_LONG_PENALTY : p.part === 'rise' ? 0.5 : 1);
    return s;
  }, 0);
}

export function predictAllBottomSizes(body, product) {
  return (product.sizes ?? [])
    .filter((s) => hasBottomMeasurements(s.measurements))
    .map((s) => {
      const r = predictBottomFit(body, s.measurements, { articleType: product.articleType, fitType: product.fitType, stretch: product.fabric?.stretch });
      return { size: s.label, stock: s.stock, ...r, score: bottomScore(r.parts) };
    });
}

export function recommendBottomSize(body, product) {
  const results = predictAllBottomSizes(body, product);
  if (!results.length) return null;
  const available = results.filter((r) => r.stock?.status !== 'out_of_stock');
  const pool = available.length ? available : results;
  return pool.reduce((best, r) => (r.score < best.score ? r : best)).size;
}

// ───────── 신발 핏 예측 ─────────
// 발 길이 + 여유(운동화 5~10mm, 구두·플랫·힐 3~7mm, 샌들 0~8mm)로 맞는 사이즈를 고름.
// 발볼이 넓은데 상품이 '발볼 넓음'이 아니면 반 사이즈(5mm) 업을 권함.

export const SHOE_ALLOWANCE = { sneakers: [5, 10], formal: [3, 7], sandal: [0, 8] };
export const SHOE_KIND_LABEL = { sneakers: '운동화', formal: '구두', sandal: '샌들' };
const SHOE_STATUS_LABEL = { tight: '작음', fit: '적당', loose: '큼' };

export function shoeKind(articleType) {
  if (['Formal Shoes', 'Flats', 'Heels'].includes(articleType)) return 'formal';
  if (['Sandals', 'Sports Sandals'].includes(articleType)) return 'sandal';
  return 'sneakers';
}

const shoeMm = (s) => (isNum(s.measurements?.lengthMm) ? s.measurements.lengthMm : Number.parseInt(s.label, 10));

/**
 * @returns { kind, allowance:[min,max], sizes:[{ size, mm, diff, status, statusLabel, message }], recommended, best, upSize, advice:[] } | null
 */
export function predictShoeFit(body, product) {
  const foot = body?.footLength;
  if (!isNum(foot) || product?.category !== 'shoes') return null;
  const kind = shoeKind(product.articleType);
  const [min, max] = SHOE_ALLOWANCE[kind];
  const sizes = (product.sizes ?? [])
    .map((s) => ({ s, mm: shoeMm(s) }))
    .filter((x) => isNum(x.mm))
    .map(({ s, mm }) => {
      const diff = mm - foot;
      const status = diff < min ? FIT.TIGHT : diff > max ? FIT.LOOSE : FIT.FIT;
      const message =
        status === FIT.FIT
          ? `발 길이보다 ${diff}mm 여유로 ${SHOE_KIND_LABEL[kind]}에 알맞아요.`
          : status === FIT.TIGHT
            ? diff < 0
              ? `발보다 ${-diff}mm 작아 신기 어려워요.`
              : `여유가 ${diff}mm뿐이라 발끝이 닿아요.`
            : `여유가 ${diff}mm로 커서 뒤꿈치가 헐거워요.`;
      return { size: s.label, mm, stock: s.stock, diff, status, statusLabel: SHOE_STATUS_LABEL[status], message, score: status === FIT.FIT ? Math.abs(diff - (min + max) / 2) / 10 : 3 + Math.abs(diff - (min + max) / 2) / 10 };
    })
    .sort((a, b) => a.mm - b.mm);
  if (!sizes.length) return null;
  // 여유 범위 안에서 가장 작은 사이즈(발에 가장 맞음). 없으면 가장 가까운 사이즈
  const fits = sizes.filter((x) => x.status === FIT.FIT);
  const best = fits.length ? fits[0] : sizes.reduce((a, x) => (x.score < a.score ? x : a));
  const advice = [];
  let upSize = null;
  if (body.footWidth === 'wide' && product.shoeWidth !== 'wide') {
    upSize = sizes.find((x) => x.mm >= best.mm + 5)?.size ?? null;
    advice.push(upSize ? `발볼이 넓어 반 사이즈 업(${upSize}) 권장` : '발볼이 넓어 반 사이즈 업이 좋지만 더 큰 사이즈가 없어요');
  } else if (body.footWidth === 'wide' && product.shoeWidth === 'wide') {
    advice.push('발볼 넓은 제품이라 원래 사이즈로 충분해요');
  } else if (body.footWidth === 'narrow' && product.shoeWidth === 'wide') {
    advice.push('발볼이 좁아 발볼 넓은 제품은 헐거울 수 있어요');
  }
  return { kind, allowance: [min, max], sizes, recommended: best.size, best, upSize, advice };
}
