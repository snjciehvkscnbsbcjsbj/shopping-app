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
export function parseSizeTable(table, kind) {
  const rows = (table ?? []).map((r) => (r ?? []).map(clean)).filter((r) => r.some((c) => c));
  if (rows.length < 2 || !RULES[kind]) return { kind, fields: [], sizes: [] };
  const grid = orient(rows);
  const header = grid[0];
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
  return { kind, fields: cols.map((c) => c.field), sizes };
}

/** 여러 표 중 실측표로 가장 그럴듯한 것 하나를 고름 */
export function pickSizeTable(tables, kind) {
  let best = null;
  for (const t of tables ?? []) {
    const parsed = parseSizeTable(t, kind);
    const score = parsed.sizes.length * parsed.fields.length;
    if (score > 0 && (!best || score > best.score)) best = { ...parsed, score, raw: t };
  }
  return best;
}

/** 핏 예측에 쓸 수 있는지: 상의 다섯 항목(어깨·가슴단면·총장·소매길이·소매통)이 모두 숫자 */
export function isFitReadyTop(measurements) {
  return Boolean(measurements) && TOP_FIELDS.every((f) => typeof measurements[f] === 'number' && Number.isFinite(measurements[f]));
}
