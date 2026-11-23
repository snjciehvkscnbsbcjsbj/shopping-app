// 실측표(글자 표 또는 비전 모델이 읽은 표)를 사이즈별 실측 값으로 바꿈.
// 입력은 2차원 문자열 배열(표의 행×칸). 사이즈가 행 방향이든 열 방향이든 처리하고,
// 둘레 값은 단면(÷2)으로 환산함. 읽을 수 없는 칸은 null.

export const TOP_FIELDS = ['shoulderWidth', 'chestHalf', 'totalLength', 'sleeveLength', 'sleeveWidth'];
export const BOTTOM_FIELDS = ['waistHalf', 'hipHalf', 'thighHalf', 'rise', 'hemHalf', 'totalLength'];

export const FIELD_LABELS = {
  shoulderWidth: '어깨너비',
  chestHalf: '가슴단면',
  totalLength: '총장',
  sleeveLength: '소매길이',
  sleeveWidth: '소매통',
  waistHalf: '허리단면',
  hipHalf: '엉덩이단면',
  thighHalf: '허벅지단면',
  rise: '밑위',
  hemHalf: '밑단단면',
};

// 순서가 중요: '소매길이'가 '길이'(총장)보다 먼저, '밑단'이 '단면' 일반 규칙보다 먼저 걸려야 함
const RULES = {
  top: [
    ['sleeveWidth', /소매\s*(통|단면|폭|둘레|너비)|sleeve\s*(width|opening)|cuff/i],
    ['sleeveLength', /소매\s*(길이|기장)?$|소매\s*(길이|기장)|sleeve(\s*length)?$/i],
    ['shoulderWidth', /어깨|shoulder/i],
    ['chestHalf', /가슴|chest|bust/i],
    ['totalLength', /총\s*장|총\s*기장|^기장$|^길이$|^length$|total\s*length|body\s*length/i],
  ],
  bottom: [
    ['hemHalf', /밑단|hem|leg\s*opening/i],
    ['rise', /밑위|rise/i],
    ['thighHalf', /허벅지|thigh/i],
    ['hipHalf', /엉덩이|힙|hip/i],
    ['waistHalf', /허리|waist/i],
    ['totalLength', /총\s*장|총\s*기장|^기장$|^길이$|^length$|outseam|total\s*length/i],
  ],
};

const SIZE_LABEL = /^(x{0,3}s|x{0,3}l|m|f|free|one\s*size|os|\d{2,3}|[0-9]?x{1,3}l|\d(xl)?)$/i;
const CIRCUMFERENCE = /둘레|circumference|round/i;
const IGNORE_COLUMN = /사이즈|size|cm|구분|^$/i;

/** "68", "68.5cm", "약 68", "68~70" → 숫자. 비었거나 "-"면 null */
export function parseNumber(text) {
  if (text == null) return null;
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  const m = String(text).replace(/,/g, '.').match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n > 0 && n < 400 ? n : null;
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** 머리글 하나 → 필드 이름 (없으면 null) */
export function matchField(header, kind) {
  const h = clean(header).replace(/\(.*?\)/g, '').trim();
  if (!h || !RULES[kind]) return null;
  for (const [field, re] of RULES[kind]) if (re.test(h)) return field;
  return null;
}

function looksLikeSize(label) {
  const l = clean(label).replace(/\(.*?\)/g, '').trim();
  return SIZE_LABEL.test(l) || /^\d{2,3}\s*\(/.test(clean(label));
}

/** 표 방향 판단: 첫 열이 사이즈 이름이면 '행=사이즈', 첫 행이 사이즈 이름이면 '열=사이즈' */
function orient(rows) {
  const firstCol = rows.slice(1).map((r) => r[0]);
  const firstRow = rows[0].slice(1);
  const colScore = firstCol.filter(looksLikeSize).length / Math.max(1, firstCol.length);
  const rowScore = firstRow.filter(looksLikeSize).length / Math.max(1, firstRow.length);
  if (rowScore > colScore) {
    // 전치해서 항상 '행=사이즈'로 맞춤
    const width = Math.max(...rows.map((r) => r.length));
    return Array.from({ length: width }, (_, c) => rows.map((r) => r[c] ?? ''));
  }
  return rows;
}

/**
 * 표 → { kind, fields, sizes: [{label, measurements}] }
 * kind: 'top' | 'bottom'. 실측 칸이 하나도 안 잡히면 sizes는 빈 배열.
 */
export function parseSizeTable(table, kind, { labelCandidates = [] } = {}) {
  const rows = (table ?? []).map((r) => (r ?? []).map(clean)).filter((r) => r.some((c) => c));
  if (rows.length < 2 || !RULES[kind]) return { kind, fields: [], sizes: [] };
  const { header, body, labelsMissing } = alignLabelColumn(orient(rows), kind);
  let labelsGuessed = false;
  if (labelsMissing) {
    // 사이즈 이름 칸이 표에 없음(첫 열 고정 표를 따로 그리는 페이지 등) → 같은 개수의 사이즈 이름 목록을 찾아 붙임
    const found = labelCandidates.map(sizeLabelsOf).find((l) => l.length === body.length);
    labelsGuessed = !found;
    body.forEach((r, i) => r.unshift(found ? found[i] : `사이즈${i + 1}`));
  }
  const grid = [header, ...body];
  const columns = header.map((h, i) => {
    if (i === 0 && IGNORE_COLUMN.test(h)) return null;
    const field = matchField(h, kind);
    return field ? { i, field, half: CIRCUMFERENCE.test(h) } : null;
  });
  const used = new Set();
  const cols = columns.filter((c) => c && !used.has(c.field) && used.add(c.field));
  if (!cols.length) return { kind, fields: [], sizes: [] };

  const fields = kind === 'top' ? TOP_FIELDS : BOTTOM_FIELDS;
  const sizes = [];
  for (const row of grid.slice(1)) {
    const label = clean(row[0]).replace(/\s*\(.*?\)\s*/g, ' ').trim() || clean(row[0]);
    if (!label) continue;
    const m = Object.fromEntries(fields.map((f) => [f, null]));
    let found = 0;
    for (const c of cols) {
      let v = parseNumber(row[c.i]);
      if (v != null && c.half) v = Math.round((v / 2) * 10) / 10;
      if (v != null) found++;
      m[c.field] = v;
    }
    if (found) sizes.push({ label, measurements: m });
  }
  return { kind, fields: cols.map((c) => c.field), sizes, table: grid, ...(labelsMissing ? { labelsFrom: labelsGuessed ? 'none' : 'other' } : {}) };
}

const mostCommonLength = (rows) => {
  const count = new Map();
  for (const r of rows) count.set(r.length, (count.get(r.length) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
};

/**
 * 첫 열이 '사이즈 이름' 칸이 되도록 맞춤.
 * - 머리글 첫 칸이 측정 항목(예: 총장)이면 모서리 칸이 빠진 것 → 머리글 앞에 빈 칸 추가
 *   · 이때 행 길이가 머리글과 같으면 행에도 사이즈 이름이 없는 것(labelsMissing)
 * - 머리글은 모서리 칸이 있는데 행이 한 칸 짧으면 행에 사이즈 이름이 없는 것(labelsMissing)
 */
function alignLabelColumn(grid, kind) {
  let header = [...grid[0]];
  const body = grid.slice(1).map((r) => [...r]);
  const width = mostCommonLength(body);
  let labelsMissing = false;
  if (matchField(header[0], kind)) {
    labelsMissing = width <= header.length;
    header = ['', ...header];
  } else if (width === header.length - 1 && !body.every((r) => looksLikeSize(r[0]) && parseNumber(r[0]) == null)) {
    labelsMissing = true;
  }
  return { header, body, labelsMissing };
}

/** 표/목록에서 사이즈 이름만 뽑음 (모서리 칸 'cm'·'사이즈' 등은 버림) */
export function sizeLabelsOf(candidate) {
  const cells = (Array.isArray(candidate) ? candidate : []).flat(2).map(clean).filter(Boolean);
  const labels = cells.filter((c) => !IGNORE_COLUMN.test(c) || looksLikeSize(c)).map((c) => c.replace(/\s*\(.*?\)\s*/g, ' ').trim() || c);
  return labels.length && labels.every((l) => looksLikeSize(l)) ? [...new Set(labels)] : [];
}

/**
 * 여러 표 중 실측표로 가장 그럴듯한 것 하나를 고름.
 * sizeHints: 페이지의 사이즈 옵션 글자들(사이즈 이름 칸이 표에 없을 때 사용)
 */
export function pickSizeTable(tables, kind, { sizeHints = [] } = {}) {
  let best = null;
  const list = tables ?? [];
  for (const t of list) {
    // 사이즈 이름 후보: 다른 표(사이즈 이름만 있는 첫 열 표) → 페이지 사이즈 옵션
    const labelCandidates = [...list.filter((o) => o !== t), sizeHints];
    const parsed = parseSizeTable(t, kind, { labelCandidates });
    // 사이즈 이름을 못 찾아 '사이즈1…'로 채운 표는 점수를 낮춤
    const score = parsed.sizes.length * parsed.fields.length * (parsed.labelsFrom === 'none' ? 0.5 : 1);
    if (score > 0 && (!best || score > best.score)) best = { ...parsed, score, raw: parsed.table ?? t };
  }
  return best;
}

/** 핏 예측에 꼭 필요한 상의 항목. 소매통은 없어도 됨(판정은 '정보 없음', 3D는 추정) */
export const REQUIRED_TOP_FIELDS = ['shoulderWidth', 'chestHalf', 'totalLength', 'sleeveLength'];

/** 핏 예측에 쓸 수 있는지: 어깨너비·가슴단면·총장·소매길이 네 항목이 모두 숫자 */
export function isFitReadyTop(measurements) {
  return Boolean(measurements) && REQUIRED_TOP_FIELDS.every((f) => typeof measurements[f] === 'number' && Number.isFinite(measurements[f]));
}
