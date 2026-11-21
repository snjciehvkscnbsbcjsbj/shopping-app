// 정면 SVG 마네킹 + 입힌 상의 좌표 계산. 단위는 전부 cm (SVG viewBox도 cm).
// x=0이 몸 중심(오른쪽 +), y는 아래로 증가, 발바닥(바닥)이 FLOOR_Y. 키가 다르면 머리 위치가 달라짐.
// React·DOM 없는 순수 함수. 컴포넌트(Mannequin.jsx)는 여기서 받은 path 문자열을 그리기만 함.
import { effectiveSleeveLength, FIT } from './fitPredict.js';

export const FLOOR_Y = 212;
/** 키 눈금은 0cm ~ (키 + RULER_EXTRA)cm 까지만 보여 줌 → 마네킹이 캔버스 높이의 대부분을 차지 */
export const RULER_EXTRA = 15;
/** 캔버스 좌우 반폭 (cm). 왼쪽 끝에 키 눈금, 양옆에 핏 라벨 */
export const VIEW_HALF_WIDTH = 112;

/** 키에 맞춘 viewBox: 위는 (키+15cm) 눈금 조금 위, 아래는 받침대까지 */
export function viewBoxFor(height) {
  const y = FLOOR_Y - (height + RULER_EXTRA) - 4;
  return { x: -VIEW_HALF_WIDTH, y, width: VIEW_HALF_WIDTH * 2, height: FLOOR_Y + 7 - y };
}

/**
 * 둘레 → 정면에서 보이는 폭 비율. 몸통 단면을 납작한 타원으로 보고 대략 둘레 × 0.33.
 * 팔은 원기둥으로 보고 폭 = 둘레 / π.
 */
export const CIRC_TO_FRONT_WIDTH = 0.33;
/** 옷 여유분(옷 둘레 − 몸 둘레) 1cm당 옆선이 몸에서 떨어지는 거리(한쪽, cm) */
export const EASE_TO_SIDE = 0.22;
/** 천 두께: 몸에 밀착해도 이만큼은 떠 있음 */
export const FABRIC = 0.35;
/** 소매가 팔에 붙는 구간의 추가 여유: 곡선 보간 때문에 팔이 소매 밖으로 비치지 않게 */
const HUG_MARGIN = 0.45;
/** 팔이 몸통에서 벌어진 각도 (A 포즈) */
export const ARM_ANGLE = (13 * Math.PI) / 180;
/** soft 어깨: 소매가 어깨 캡에 붙어 있다가 원래 소매통까지 넓어지는 구간 길이 (cm) */
export const SOFT_SLEEVE_BLEND = 7;
/** structured 어깨: 목옆점에서 어깨 끝까지 어깨선 기울기 (cm 내려감 / cm). 거의 수평 */
export const STRUCTURED_SHOULDER_SLOPE = 0.08;

/**
 * 체형 단계별 형태 강조 (치수 변화 위에 덧붙여 한눈에 보이게). 단계값: 낮음 −1 / 보통 0 / 높음 +1.
 * 각 값은 해당 폭에 곱하는 비율.
 */
export const SHAPE_EMPHASIS = {
  fat: { waist: 0.07, loveHandle: 0.08, hip: 0.03, arm: 0.04, thigh: 0.06, neck: 0.04 },
  depth: { chest: 0.05, lats: 0.05, ribs: 0.04, waist: 0.03 },
  muscle: { chest: 0.03, lats: 0.03, arm: 0.08, deltoid: 0.14, bicep: 0.12, forearm: 0.08, thigh: 0.05, neck: 0.08, traps: 0.9 },
};

// ───────── 작은 도구 ─────────
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smoothstep = (u) => u * u * (3 - 2 * u);
const r2 = (n) => Math.round(n * 100) / 100;
const P = (x, y, corner = false) => ({ x, y, corner });
const linspace = (a, b, n) => Array.from({ length: n }, (_, i) => lerp(a, b, n === 1 ? 0 : i / (n - 1)));

/** [[x, y], ...] (x 오름차순) 표에서 선형 보간 */
function interp(table, x) {
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (x <= table[i][0]) {
      const [x0, y0] = table[i - 1];
      const [x1, y1] = table[i];
      return lerp(y0, y1, (x - x0) / (x1 - x0 || 1));
    }
  }
  return table[table.length - 1][1];
}

/** 점들을 Catmull-Rom → 3차 베지어로 매끄럽게 잇는 닫힌 path. corner:true인 점은 각지게 */
export function smoothClosedPath(pts, k = 1) {
  const n = pts.length;
  let d = `M ${r2(pts[0].x)} ${r2(pts[0].y)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    const c1 = p1.corner ? p1 : { x: p1.x + ((p2.x - p0.x) / 6) * k, y: p1.y + ((p2.y - p0.y) / 6) * k };
    const c2 = p2.corner ? p2 : { x: p2.x - ((p3.x - p1.x) / 6) * k, y: p2.y - ((p3.y - p1.y) / 6) * k };
    d += ` C ${r2(c1.x)} ${r2(c1.y)} ${r2(c2.x)} ${r2(c2.y)} ${r2(p2.x)} ${r2(p2.y)}`;
  }
  return `${d} Z`;
}

/** 열린 곡선 버전 */
export function smoothOpenPath(pts) {
  const n = pts.length;
  let d = `M ${r2(pts[0].x)} ${r2(pts[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, n - 1)];
    const c1 = p1.corner ? p1 : { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = p2.corner ? p2 : { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${r2(c1.x)} ${r2(c1.y)} ${r2(c2.x)} ${r2(c2.y)} ${r2(p2.x)} ${r2(p2.y)}`;
  }
  return d;
}

/** 오른쪽 절반 점(첫 점과 끝 점은 x=0)을 좌우 대칭해 닫힌 점 목록으로 */
function mirrorClosed(right) {
  const left = right.slice(1, -1).reverse().map((p) => P(-p.x, p.y, p.corner));
  return [...right, ...left];
}

const mirrorPts = (pts) => pts.map((p) => P(-p.x, p.y, p.corner));
const quad = (a, c, b) => `M ${r2(a.x)} ${r2(a.y)} Q ${r2(c.x)} ${r2(c.y)} ${r2(b.x)} ${r2(b.y)}`;

/**
 * a → b 를 잇는 자연스러운 S자 곡선(3차 베지어). bend는 진행 방향에 수직으로 휘는 정도(cm).
 * 앞쪽은 bend만큼, 뒤쪽은 반대로 살짝 휘어 천 주름처럼 보임.
 */
function bendCurve(a, b, bend) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const c1 = P(a.x + dx * 0.3 + nx * bend, a.y + dy * 0.3 + ny * bend);
  const c2 = P(a.x + dx * 0.72 - nx * bend * 0.55, a.y + dy * 0.72 - ny * bend * 0.55);
  return `M ${r2(a.x)} ${r2(a.y)} C ${r2(c1.x)} ${r2(c1.y)} ${r2(c2.x)} ${r2(c2.y)} ${r2(b.x)} ${r2(b.y)}`;
}

/** 'low'|'normal'|'high' 같은 단계 → −1 / 0 / +1 */
const level = (value, low, high) => (value === high ? 1 : value === low ? -1 : 0);

// ───────── 몸 기준점 ─────────

/**
 * 몸 주요 기준점. 마네킹과 옷이 공유.
 * @param body  { shoulderWidth, chestCirc, waistCirc, armCirc, armLength, torsoLength, headRatio }
 * @param opts  { gender, bodyFat: 'lean'|'normal'|'chubby', torsoDepth: 'thin'|'normal'|'thick',
 *                muscleMass: 'low'|'normal'|'muscular' }  (muscular: true 도 받음)
 */
export function bodyLandmarks(body, height, opts = {}) {
  const H = height;
  const top = FLOOR_Y - H;
  const headH = body.headRatio * H;
  const headHalf = headH * 0.37;
  const chinY = top + headH;
  const neckBaseY = chinY + 0.025 * H; // 목뒤점(경추) 높이 ≈ 키의 85%
  const shoulderY = neckBaseY + 3.2; // 어깨 끝점
  const chestY = neckBaseY + body.torsoLength * 0.36;
  const armpitY = chestY - 3;
  const waistY = neckBaseY + body.torsoLength;
  const crotchY = FLOOR_Y - 0.47 * H;
  const hipY = Math.min(waistY + 0.09 * H, crotchY - 3);
  const ribY = lerp(chestY, waistY, 0.5);
  const loveY = lerp(waistY, hipY, 0.35); // 옆구리(러브핸들)
  const kneeY = FLOOR_Y - 0.285 * H;
  const calfY = kneeY + 0.075 * H;
  const ankleY = FLOOR_Y - 0.045 * H;

  const female = opts.gender === 'female';
  const fat = level(opts.bodyFat, 'lean', 'chubby');
  const depth = level(opts.torsoDepth, 'thin', 'thick');
  const mus = opts.muscular === true ? 1 : level(opts.muscleMass, 'low', 'muscular');
  const muscular = mus > 0;
  const E = SHAPE_EMPHASIS;
  const fatUp = Math.max(fat, 0);

  const chestX = ((body.chestCirc * CIRC_TO_FRONT_WIDTH) / 2) * (1 + E.depth.chest * depth + E.muscle.chest * mus);
  const baseWaistX = (body.waistCirc * CIRC_TO_FRONT_WIDTH) / 2;
  const waistX = baseWaistX * (1 + E.fat.waist * fat + E.depth.waist * depth);
  const hipX = (female ? Math.max(baseWaistX * 1.3, chestX * 1.02) : Math.max(baseWaistX * 1.07, chestX * 0.94)) * (1 + E.fat.hip * fat);
  const armpitX = chestX * (0.97 + E.depth.lats * depth + E.muscle.lats * mus); // 광배·등 폭
  const ribX = lerp(chestX, waistX, 0.45) * (1 + E.depth.ribs * depth);
  const loveX = fatUp > 0 ? waistX * (1 + E.fat.loveHandle * fatUp) : lerp(waistX, hipX, 0.35);
  const neckHalf = Math.max(headHalf * 0.55, body.chestCirc * 0.062) * (1 + E.muscle.neck * Math.max(mus, 0) + E.fat.neck * fatUp);
  const shoulderX = body.shoulderWidth / 2;

  // 팔: A0에서 ARM_ANGLE 방향으로 armLength만큼. A0는 바깥 가장자리가 어깨 끝점에 오도록 잡음
  const armW = (body.armCirc / Math.PI) * (1 + E.fat.arm * fat + E.muscle.arm * mus);
  const sin = Math.sin(ARM_ANGLE), cos = Math.cos(ARM_ANGLE);
  const A0 = { x: shoulderX - armW * 0.5, y: shoulderY + 1.2 };
  const armLength = body.armLength;
  const handL = 0.108 * H;
  const armProfile = [
    [0, 1.04 + E.muscle.deltoid * mus + 0.03 * fat], // 삼각근
    [0.12, 1.0 + E.muscle.deltoid * 0.5 * mus],
    [0.3, 0.96 + E.muscle.bicep * mus + 0.04 * fat], // 이두
    [0.47, 0.74], // 팔꿈치
    [0.58, 0.8 + E.muscle.forearm * mus], // 전완
    [0.85, 0.62],
    [1, 0.54], // 손목
    [1.25, 0.7], // 손 (소매가 손등을 덮을 때)
  ];
  const armHalf = (t) => (interp(armProfile, t / armLength) * armW) / 2;
  const armPoint = (t, side) => ({ x: side * (A0.x + sin * t), y: A0.y + cos * t });
  /** 팔 축에서 수직으로 half만큼 떨어진 바깥(outer)/안쪽 가장자리 점 */
  const armEdge = (t, side, outer, half = armHalf(t)) => {
    const a = armPoint(t, side);
    const sg = outer ? 1 : -1;
    return P(a.x + side * cos * half * sg, a.y - sin * half * sg);
  };

  const bodyHalfTable = [
    [armpitY, armpitX],
    [chestY, chestX],
    [ribY, ribX],
    [waistY, waistX],
    [loveY, loveX],
    [hipY, hipX],
    [crotchY, hipX * 0.97],
    [FLOOR_Y, hipX * 0.97],
  ];
  const bodyHalfAt = (y) => interp(bodyHalfTable, y);

  // 어깨 경사(승모근 곡선): 목옆에서 가파르게 내려가다 어깨 끝으로 갈수록 완만, 끝에서 팔 쪽으로 둥글게 꺾임.
  // 근육질이면 승모근이 높아 목옆이 올라감
  const slope = {
    x0: neckHalf,
    y0: neckBaseY - 1.4 - E.muscle.traps * Math.max(mus, 0),
    x1: shoulderX - 1,
    y1: shoulderY - 0.2,
  };
  const slopeY = (x) => {
    if (x <= slope.x0) return slope.y0;
    if (x <= slope.x1) {
      const u = (x - slope.x0) / (slope.x1 - slope.x0);
      return slope.y0 + (slope.y1 - slope.y0) * (1 - (1 - u) ** 1.7);
    }
    const d = x - slope.x1;
    return slope.y1 + d * d * 0.55;
  };

  return {
    H, top, headH, headHalf, chinY, neckBaseY, shoulderY, chestY, armpitY, ribY, waistY, loveY, hipY, crotchY, kneeY, calfY, ankleY,
    chestX, waistX, hipX, armpitX, ribX, loveX, neckHalf, shoulderX, armW, sin, cos, A0, armLength, handL,
    female, muscular, fat, depth, mus,
    armHalf, armPoint, armEdge, bodyHalfAt, slopeY,
  };
}

// ───────── 마네킹 ─────────

/** 다리 한 쪽의 (y, 중심 x, 반폭) 표 */
function legRows(L) {
  const { hipX: h, hipY, crotchY, kneeY, calfY, ankleY, fat, mus } = L;
  const thigh = 1 + SHAPE_EMPHASIS.fat.thigh * fat + SHAPE_EMPHASIS.muscle.thigh * mus;
  // 맨 위 두 줄은 몸통 뒤에 가려지는 부분. 바깥선이 엉덩이(hipX)를 넘지 않게 해서 허벅지가 튀어나오지 않음
  return [
    [L.waistY, h * 0.5, h * 0.42],
    [hipY, h * 0.5, h * 0.47],
    [crotchY, h * 0.5, h * 0.5],
    [lerp(crotchY, kneeY, 0.5), h * 0.5, h * 0.42 * thigh],
    [kneeY, h * 0.48, h * 0.27],
    [calfY, h * 0.48, h * (L.muscular ? 0.36 : 0.33) * (1 + 0.03 * fat)],
    [lerp(calfY, ankleY, 0.6), h * 0.47, h * 0.2],
    [ankleY, h * 0.46, h * 0.15],
  ];
}

function legPath(L, side) {
  const rows = legRows(L);
  const [, ac, aw] = rows[rows.length - 1];
  const outer = rows.map(([y, c, w]) => P(c + w, y));
  const inner = rows.map(([y, c, w]) => P(c - w, y)).reverse();
  const foot = [
    P(ac + aw * 1.3, FLOOR_Y - 1.8),
    P(ac + aw * 1.15, FLOOR_Y, true),
    P(ac - aw * 1.05, FLOOR_Y, true),
    P(ac - aw * 1.25, FLOOR_Y - 1.8),
  ];
  const pts = [...outer, ...foot, ...inner];
  return smoothClosedPath(side > 0 ? pts : mirrorPts(pts));
}

function armPath(L, side) {
  const { armLength: AL, armW } = L;
  const ts = [0, 0.12, 0.3, 0.47, 0.58, 0.85, 1].map((u) => u * AL);
  // 팔 윗부분(어깨 관절)은 몸통 어깨선 바로 아래를 따라감 → 어깨선 위로 튀어나오지 않고, 옷을 입혀도 비치지 않음
  const topIn = L.shoulderX - armW * 0.8;
  const topOut = L.shoulderX - 1.2;
  const cap = [P(side * topIn, L.slopeY(topIn) + 0.8), P(side * topOut, L.slopeY(topOut) + 0.5)];
  const outer = ts.map((t) => L.armEdge(t, side, true));
  const inner = ts.map((t) => L.armEdge(t, side, false)).reverse();
  return smoothClosedPath([...cap, ...outer, ...inner]);
}

function handPath(L, side) {
  const { armLength: AL, handL } = L;
  const ang = L.sin * 0.55; // 손은 팔보다 조금 더 수직
  const dir = { x: side * ang, y: Math.sqrt(1 - ang * ang) };
  const nrm = { x: side * dir.y, y: -Math.abs(dir.x) };
  const w = L.armHalf(AL);
  const base = L.armPoint(AL - 1, side);
  const at = (u, off) => P(base.x + dir.x * handL * u + nrm.x * off, base.y + dir.y * handL * u + nrm.y * off);
  return smoothClosedPath([
    at(0, w), at(0.4, w * 1.2), at(0.78, w * 0.95), at(1, 0),
    at(0.8, -w * 0.85), at(0.45, -w * 1.15), at(0.15, -w * 1.05), at(0, -w),
  ]);
}

function headPath(L) {
  const { top, headH: h, headHalf: w } = L;
  return smoothClosedPath(
    mirrorClosed([
      P(0, top), P(w * 0.78, top + 0.07 * h), P(w, top + 0.38 * h), P(w * 0.9, top + 0.62 * h),
      P(w * 0.55, top + 0.88 * h), P(0, top + h),
    ]),
  );
}

function torsoPath(L) {
  const { chinY, neckHalf: n, shoulderX: s, shoulderY, hipY, hipX, crotchY } = L;
  const y0 = L.slopeY(n);
  return smoothClosedPath(
    mirrorClosed([
      P(0, chinY - 2),
      P(n * 0.92, chinY - 2),
      P(n * 0.97, Math.min(y0 - 1.4, chinY + 1)),
      // 승모근 곡선을 따라 여러 점
      ...[0.06, 0.3, 0.6, 0.85].map((u) => {
        const x = lerp(n, s - 1.2, u);
        return P(x, L.slopeY(x));
      }),
      P(s + 0.2, shoulderY + 2.2),
      P(L.armpitX, L.armpitY),
      P(L.chestX, L.chestY),
      P(L.ribX, L.ribY),
      P(L.waistX, L.waistY),
      P(L.loveX, L.loveY),
      P(hipX, hipY),
      // 사타구니 선: 골반 바깥 → 가랑이로 비스듬히 (다리와의 경계가 자연스러운 V자)
      P(hipX * 0.97, lerp(hipY, crotchY, 0.35)),
      P(hipX * 0.45, crotchY - 1.5),
      P(0, crotchY + 0.5),
    ]),
  );
}

/** 은은한 윤곽선(쇄골, 가슴, 근육질이면 복근·팔 근육, 통통하면 배, 두꺼우면 옆구리 등선, 무릎) */
function bodyDetails(L) {
  const torso = [];
  const arms = [];
  const legs = [];
  const both = (list, make, opacity) => [1, -1].forEach((sd) => list.push({ d: make(sd), opacity }));
  const { chestX: cx, chestY: cy, waistX: wx, waistY: wy, neckHalf, neckBaseY, shoulderX, shoulderY } = L;

  // 쇄골
  both(torso, (sd) => quad(P(sd * neckHalf * 0.95, neckBaseY + 0.2), P(sd * shoulderX * 0.55, neckBaseY + 1.6), P(sd * shoulderX * 0.82, shoulderY - 0.2)), 0.22);

  if (L.female) {
    both(torso, (sd) => quad(P(sd * cx * 0.12, cy - 1.5), P(sd * cx * 0.5, cy + 5.5), P(sd * cx * 0.92, cy - 2.5)), 0.32);
  } else {
    // 가슴 아래 윤곽 (근육질이면 진하고 크게)
    const pec = L.muscular ? 5.2 : 4.4;
    both(torso, (sd) => quad(P(sd * cx * 0.08, cy + 2.2), P(sd * cx * 0.55, cy + pec), P(sd * cx * 0.93, cy - 1.2)), L.muscular ? 0.45 : 0.16);
  }

  if (L.muscular) {
    torso.push({ d: `M 0 ${r2(L.armpitY - 1)} L 0 ${r2(cy + 2)}`, opacity: 0.28 });
    torso.push({ d: `M 0 ${r2(cy + 4.5)} L 0 ${r2(wy + 1)}`, opacity: 0.26 });
    for (const u of [0.32, 0.56, 0.8]) {
      const y = lerp(cy, wy, u);
      both(torso, (sd) => quad(P(sd * 0.8, y), P(sd * wx * 0.4, y + 0.9), P(sd * wx * 0.66, y - 0.3)), 0.22);
    }
    both(torso, (sd) => quad(P(sd * cx * 0.86, cy + 3), P(sd * wx * 0.98, wy - 3), P(sd * L.hipX * 0.72, L.hipY)), 0.22);
    // 승모근: 목옆 → 어깨로 볼록
    both(torso, (sd) => quad(P(sd * neckHalf * 1.05, L.slopeY(neckHalf) + 1.2), P(sd * lerp(neckHalf, shoulderX, 0.45), L.slopeY(neckHalf) + 0.8), P(sd * shoulderX * 0.78, shoulderY + 0.4)), 0.2);
    for (const sd of [1, -1]) {
      const h = (t) => L.armHalf(t);
      const AL = L.armLength;
      // 삼각근-이두 경계, 이두, 전완
      arms.push({ d: smoothOpenPath([L.armEdge(0.06 * AL, sd, true, h(0.06 * AL) * 0.1), L.armEdge(0.2 * AL, sd, true, h(0.2 * AL) * 0.7), L.armEdge(0.27 * AL, sd, true, h(0.27 * AL) * 0.98)]), opacity: 0.3 });
      arms.push({ d: smoothOpenPath([L.armEdge(0.16 * AL, sd, false, h(0.16 * AL) * 0.5), L.armEdge(0.3 * AL, sd, false, h(0.3 * AL) * 0.2), L.armEdge(0.43 * AL, sd, false, h(0.43 * AL) * 0.5)]), opacity: 0.26 });
      arms.push({ d: smoothOpenPath([L.armEdge(0.52 * AL, sd, true, h(0.52 * AL) * 0.3), L.armEdge(0.66 * AL, sd, true, 0), L.armEdge(0.8 * AL, sd, false, h(0.8 * AL) * 0.2)]), opacity: 0.18 });
    }
  }

  if (L.fat > 0) {
    // 아랫배 볼록한 선 + 배꼽 + 옆구리 접힘
    const by = lerp(wy, L.hipY, 0.75);
    torso.push({ d: quad(P(-wx * 0.72, lerp(wy, L.hipY, 0.25)), P(0, by + 3.2), P(wx * 0.72, lerp(wy, L.hipY, 0.25))), opacity: 0.38 });
    torso.push({ d: quad(P(-0.7, wy - 0.6), P(0, wy + 0.5), P(0.7, wy - 0.6)), opacity: 0.4 });
    both(torso, (sd) => quad(P(sd * L.loveX * 0.98, L.loveY - 1.8), P(sd * L.loveX * 0.84, L.loveY + 0.2), P(sd * L.loveX * 0.95, L.loveY + 2.2)), 0.3);
  }

  if (L.depth > 0) {
    // 넓은 등(광배) 윤곽: 겨드랑이에서 옆구리로
    both(torso, (sd) => quad(P(sd * L.armpitX * 0.97, L.armpitY + 1), P(sd * L.armpitX * 0.98, lerp(L.armpitY, L.ribY, 0.6)), P(sd * L.ribX * 0.9, L.ribY + 2)), 0.22);
  }

  // 무릎
  const knee = legRows(L)[4];
  both(legs, (sd) => quad(P(sd * (knee[1] - knee[2] * 0.6), L.kneeY + 0.8), P(sd * knee[1], L.kneeY + 2.6), P(sd * (knee[1] + knee[2] * 0.6), L.kneeY + 0.8)), 0.18);

  return { torso, arms, legs };
}

/**
 * 마네킹 도형 (모두 SVG path 문자열 또는 속성 객체)
 * @param opts { gender, bodyFat, torsoDepth, muscleMass }
 */
export function mannequinShapes(body, height, opts = {}) {
  const L = bodyLandmarks(body, height, opts);
  return {
    head: headPath(L),
    torso: torsoPath(L),
    arms: [armPath(L, 1), armPath(L, -1)],
    hands: [handPath(L, 1), handPath(L, -1)],
    legs: [legPath(L, 1), legPath(L, -1)],
    details: bodyDetails(L),
    // 왼쪽 위 광원 → 그림자는 오른쪽으로
    shadow: { cx: r2(L.hipX * 0.5 + 5), cy: FLOOR_Y + 0.8, rx: r2(L.hipX * 2.4), ry: 2.6 },
    stand: {
      plate: { cx: 0, cy: FLOOR_Y + 1.2, rx: r2(L.hipX * 1.9), ry: 2.3 },
      plateEdge: { cx: 0, cy: FLOOR_Y + 2.2, rx: r2(L.hipX * 1.9), ry: 2.3 },
      rod: { x: -0.6, y: r2(L.crotchY - 1), width: 1.2, height: r2(FLOOR_Y + 1.2 - (L.crotchY - 1)) },
    },
    landmarks: L,
  };
}

// ───────── 입힌 상의 ─────────

/**
 * 상의 실측으로 입은 모양 계산.
 * - 어깨 (opts.structure):
 *   · soft(기본): 목옆점부터 마네킹 승모근 곡선을 따라 천이 붙어 내려감. 옷 어깨가 넓으면 남는 천이 팔 위로
 *     둥글게 (옷어깨−몸어깨)/2 만큼 흘러내리고, 소매는 캡에 붙어 있다가 천천히 넓어짐 → 각진 모서리 없음
 *   · structured(어깨 패드): 어깨선이 거의 수평으로 서고 어깨 끝이 각짐. 옷 어깨가 넓으면 몸 밖으로 각진 채 튀어나옴
 * - 가슴: 여유분 = 가슴단면×2 − 가슴둘레. 여유 > 0 이면 옆선이 몸에서 여유×EASE_TO_SIDE 떨어지고 아래로 곧게 떨어짐,
 *         여유 ≤ 0 이면 몸에 밀착. 배·옆구리가 옷보다 나오면 그 부분은 몸을 따라 불룩해짐
 * - 총장: 목뒤점에서 totalLength 아래가 밑단
 * - 소매: 끝은 어깨 끝점에서 effectiveSleeveLength(핏 예측과 같은 계산), 폭은 소매통×2/π (팔보다 좁으면 팔에 밀착)
 * @param opts { gender, bodyFat, torsoDepth, muscleMass, structure: 'soft'|'structured' }
 */
export function garmentShapes(body, height, garment, opts = {}) {
  const L = bodyLandmarks(body, height, opts);
  const g = garment;
  const structured = opts.structure === 'structured';
  const bS = L.shoulderX;
  const gS = g.shoulderWidth / 2;
  const dropD = gS - bS; // > 0 이면 옷 어깨가 더 넓음 (한쪽 기준 cm)
  const ease = g.chestHalf * 2 - body.chestCirc;
  const gX = L.chestX + Math.max(0, ease) * EASE_TO_SIDE;
  const sideAt = (y) => Math.max(L.bodyHalfAt(y) + FABRIC, ease > 0 ? gX : 0);

  const nHalf = L.neckHalf + 1;
  const nsY = L.slopeY(nHalf) - FABRIC;
  // 어깨선 높이: soft는 몸 경사를 따라, structured는 거의 수평(몸 경사보다 위)
  const lineY = structured
    ? (x) => Math.min(L.slopeY(Math.min(x, bS)) - FABRIC, nsY + STRUCTURED_SHOULDER_SLOPE * (x - nHalf))
    : (x) => L.slopeY(Math.min(x, bS - 0.6)) - FABRIC;
  const NS = P(nHalf, nsY, true); // 목옆점
  const FD = P(0, L.neckBaseY + 4.2); // 앞목 파임 가장 아래
  const hemY = L.neckBaseY + g.totalLength;

  // 소매
  const tStart = structured ? 0 : Math.max(dropD, 0);
  const tc = Math.min(effectiveSleeveLength(body.shoulderWidth, g), L.armLength + L.handL * 0.5);
  const sleeveVis = g.sleeveWidth / Math.PI; // 소매 정면 반폭
  const sleeveHalf = (t) => {
    const u = clamp((t - tStart) / Math.max(tc - tStart, 1), 0, 1);
    const hug = L.armHalf(t) + FABRIC + HUG_MARGIN;
    const target = Math.max(hug, sleeveVis * (1 - 0.15 * u));
    if (structured) return target;
    // soft: 어깨 캡 근처에서는 팔에 붙어 있다가 SOFT_SLEEVE_BLEND 구간에 걸쳐 원래 폭으로
    return hug + (target - hug) * smoothstep(clamp((t - tStart) / SOFT_SLEEVE_BLEND, 0, 1));
  };

  let SP; // 어깨 솔기점(오른쪽)
  if (structured) SP = P(gS, lineY(gS), true);
  else if (dropD > 0) SP = L.armEdge(dropD, 1, true, sleeveHalf(dropD));
  else SP = P(gS, lineY(gS));

  const armholeY = Math.max(L.armpitY + 1.5, SP.y + g.sleeveWidth * 0.85);
  const UA = P(sideAt(armholeY), armholeY); // 겨드랑이 (옷)
  const tUA = clamp((armholeY - L.A0.y - L.sin * sleeveVis) / L.cos - 1, tStart, tc);

  // 목옆점 → 솔기점 사이 어깨선 점들
  const shoulderPts = [];
  if (structured) {
    shoulderPts.push(P(lerp(nHalf, gS, 0.5), lineY(lerp(nHalf, gS, 0.5))));
  } else {
    const xEnd = Math.min(gS, bS - 0.6);
    for (const u of [0.33, 0.66]) shoulderPts.push(P(lerp(nHalf, xEnd, u), lineY(lerp(nHalf, xEnd, u))));
    if (dropD > 0) {
      // 남는 천이 어깨 캡을 둥글게 감싸고 팔 위로 흘러내림
      shoulderPts.push(P(bS - 0.6, lineY(bS - 0.6)), L.armEdge(0, 1, true, L.armHalf(0) + FABRIC + HUG_MARGIN));
      if (dropD > 2) shoulderPts.push(L.armEdge(dropD * 0.5, 1, true, L.armHalf(dropD * 0.5) + FABRIC + HUG_MARGIN));
    }
  }

  // 몸판 (오른쪽 절반 → 대칭).
  // soft 드롭 숄더는 몸판이 몸 어깨 끝에서 멈추고 바로 겨드랑이로 — 팔 위로 흘러내리는 부분은 소매가 그림
  // (몸판 윤곽이 소매 밑에서 삐져나와 어깨 모서리가 각져 보이는 것 방지)
  // 꺾이는 끝점은 corner로: 곡선이 어깨 위로 부풀어 튀어나오지 않게 (이 꺾임은 소매에 가려짐)
  const panelShoulder =
    !structured && dropD > 0
      ? [...shoulderPts.slice(0, 2), P(shoulderPts[2].x, shoulderPts[2].y, true)]
      : [...shoulderPts, P(SP.x, SP.y, true)];
  const sideYs = linspace(UA.y, hemY, 8).slice(1, -1);
  const sidePts = [UA, ...sideYs.map((y) => P(sideAt(y), y)), P(sideAt(hemY), hemY, true)];
  const panelRight = [FD, P(nHalf * 0.72, L.neckBaseY + 2.9), NS, ...panelShoulder, ...sidePts, P(0, hemY + 0.4)];
  const panel = smoothClosedPath(mirrorClosed(panelRight));
  // 실제로 보이는 몸판 가장자리(어깨선, 옆선+밑단)만 따로: 윤곽선과 가장자리 그늘은 여기에만 그림
  const shoulderEdge = (sd) => smoothOpenPath([NS, ...panelShoulder].map((p) => P(sd * p.x, p.y, p.corner)));
  const sideHemPts = [...mirrorPts(sidePts), P(0, hemY + 0.4), ...[...sidePts].reverse()];
  const panelEdges = [shoulderEdge(1), shoulderEdge(-1), smoothOpenPath(sideHemPts)];

  // 소매 (어깨 캡까지 덮도록 안쪽으로 크게 닫음 → 팔 위에 그려도 맨살이 안 보임)
  const sleeve = (side) => {
    const m = (p) => P(side * p.x, p.y, p.corner);
    const x0 = Math.max(nHalf + 1, bS - L.armW - 1.5);
    const S0 = P(x0, lineY(x0));
    const CO = L.armEdge(tc, side, true, sleeveHalf(tc));
    const CI = L.armEdge(tc, side, false, sleeveHalf(tc));
    const innerTs = tUA < tc - 1 ? linspace(tc, tUA, 4).slice(1) : [];
    const innerAtUA = L.armEdge(tUA, side, false, sleeveHalf(tUA));

    let top; // 어깨부터 바깥선 시작까지
    let outerTs;
    if (structured) {
      // 어깨 끝이 각지게: 솔기점에서 거의 수직으로 떨어진 뒤 팔 바깥선으로
      const tTop = clamp((SP.y + 4 - L.A0.y) / L.cos, 1, tc - 1);
      top = [m(SP), P(side * (SP.x + 0.1), SP.y + 2.4)];
      outerTs = linspace(tTop, tc, 4).slice(0, -1);
    } else if (dropD > 0) {
      top = [...shoulderPts.slice(-2 - (dropD > 2 ? 1 : 0)).map(m), m(SP)];
      outerTs = linspace(tStart, tc, 6).slice(1, -1);
    } else {
      const capX = Math.max(gS, x0);
      top = [P(side * capX, lineY(capX))];
      if (capX < bS - 0.8) top.push(P(side * (bS - 0.6), lineY(bS - 0.6)));
      top.push(L.armEdge(0, side, true, sleeveHalf(0)));
      outerTs = linspace(0, tc, 6).slice(1, -1);
    }
    // 눈에 보이는 가장자리: 어깨 → 바깥선 → 소매 끝 → 안쪽선 → 겨드랑이
    const visible = [
      ...top,
      ...outerTs.map((t) => L.armEdge(t, side, true, sleeveHalf(t))),
      P(CO.x, CO.y, true),
      P(CI.x, CI.y, true),
      ...innerTs.map((t) => L.armEdge(t, side, false, sleeveHalf(t))),
      P(side * UA.x, UA.y, true),
    ];
    // 채우기: 보이는 가장자리 + 몸판 안쪽으로 크게 돌아 닫음(이 닫는 선은 몸판과 같은 색이라 안 보임, 선도 안 그림)
    const pts = [
      m(S0),
      ...visible,
      P(side * (Math.min(UA.x, Math.abs(innerAtUA.x)) - 1.5), UA.y - 3),
      L.armEdge(0, side, false, L.armHalf(0) + 1.5),
    ];
    const outline = smoothOpenPath(visible);
    // 소매 몸통(솔기 아래 ~ 소매 끝): 원통 음영·소매 주름 clip·몸판에 드리우는 그림자에 사용
    const tubeTs = linspace(Math.min(tStart, tc - 0.5), tc, 5);
    const tube = smoothClosedPath([
      ...tubeTs.map((t) => L.armEdge(t, side, true, sleeveHalf(t))),
      P(CO.x, CO.y, true),
      P(CI.x, CI.y, true),
      ...[...tubeTs].reverse().map((t) => L.armEdge(t, side, false, sleeveHalf(t))),
    ]);
    // 솔기: 어깨 솔기점 → 겨드랑이
    const sp = m(SP);
    const ua = m(UA);
    const seam = quad(sp, P(ua.x + (sp.x - ua.x) * 0.15, sp.y + (ua.y - sp.y) * 0.55), ua);
    const ct = Math.max(tc - 1.3, tStart);
    const c1 = L.armEdge(ct, side, true, sleeveHalf(ct) - 0.2);
    const c2 = L.armEdge(ct, side, false, sleeveHalf(ct) - 0.2);
    const cuffStitch = `M ${r2(c1.x)} ${r2(c1.y)} L ${r2(c2.x)} ${r2(c2.y)}`;
    return { path: smoothClosedPath(pts), outline, tube, seam, cuffStitch, CO, CI };
  };
  const sleeves = [sleeve(1), sleeve(-1)];

  const nsL = P(-NS.x, NS.y);
  const neckCurve = [nsL, P(-nHalf * 0.72, L.neckBaseY + 2.9), FD, P(nHalf * 0.72, L.neckBaseY + 2.9), NS];
  const hx = sideAt(hemY) - 0.4;

  return {
    panel,
    panelEdges,
    sleeves: sleeves.map((s) => s.path),
    sleeveOutlines: sleeves.map((s) => s.outline),
    sleeveTubes: sleeves.map((s) => s.tube),
    neckline: smoothOpenPath(neckCurve),
    necklineInner: smoothOpenPath(neckCurve.map((p, i) => P(p.x * 0.97, p.y + (i === 0 || i === 4 ? 1.2 : 1.1)))),
    seams: sleeves.map((s) => s.seam),
    cuffStitches: sleeves.map((s) => s.cuffStitch),
    hemStitch: quad(P(-hx, hemY - 1.3), P(0, hemY - 0.9), P(hx, hemY - 1.3)),
    // 주름·라벨 계산용 내부 값
    frame: {
      L, NS, FD, SP, UA, gX, ease, dropD, structured, hemY, armholeY, tStart, tc, tUA, sleeveHalf, sideAt,
      cuffs: sleeves.map((s) => ({ CO: s.CO, CI: s.CI })),
    },
  };
}

// ───────── 주름 ─────────

/** 주름 진하기 = MIN + RANGE × severity */
export const WRINKLE_OPACITY = { min: 0.34, range: 0.5 };

/**
 * 핏 결과로 주름 선 생성. 끼임 → 대각선 당김 주름, 여유 → 세로로 늘어진 주름.
 * 개수(1~4)와 진하기는 severity(0~1)에 비례. soft 어깨가 팔 위로 흘러내리면 솔기 아래 작은 처짐 주름.
 * @returns {{ panel: Array<{d, opacity, width}>, sleeves: Array<{d, opacity, width}> }}
 */
export function garmentWrinkles(shapes, fit) {
  const out = { panel: [], sleeves: [] };
  if (!fit) return out;
  const F = shapes.frame;
  const { L, UA, SP, NS, gX, hemY, tStart, tc, sleeveHalf, dropD, structured } = F;
  const sev = Object.fromEntries(fit.parts.map((p) => [p.part, p]));
  const count = (p) => 1 + Math.round(p.severity * 3);
  const opacity = (p) => r2(WRINKLE_OPACITY.min + WRINKLE_OPACITY.range * p.severity);
  // 주름마다 길이·위치가 조금씩 다르게 (규칙적인 줄무늬처럼 보이지 않도록) — 고정값이라 렌더마다 같음
  const JITTER = [0, 0.55, 0.25, 0.8];
  const sides = [1, -1];
  const mx = (sd, p) => P(sd * p.x, p.y);
  const add = (list, p, make, width = 1) => {
    for (let i = 0; i < count(p); i++) for (const sd of sides) list.push({ d: make(i, sd), opacity: opacity(p), width });
  };

  const chest = sev.chest;
  if (chest?.status === FIT.TIGHT) {
    // 겨드랑이 → 가슴 가운데로 부채꼴 당김 (위로 볼록한 곡선)
    add(out.panel, chest, (i, sd) => {
      const a = P(UA.x - 0.6, UA.y + 0.4 + i * 2);
      const b = P(UA.x * (0.28 - 0.04 * i), UA.y + 5 + i * 3.4);
      return bendCurve(mx(sd, a), mx(sd, b), -1.6 * sd);
    });
  } else if (chest?.status === FIT.LOOSE) {
    // 남는 천이 옆선 쪽에서 처지며 밑단으로 갈수록 갈라지는 세로 주름
    add(out.panel, chest, (i, sd) => {
      const x = gX * [0.78, 0.52, 0.92, 0.32][i];
      const y0 = lerp(L.chestY + 3, hemY - 10, JITTER[i]) + (sd > 0 ? 1.5 : 0);
      return bendCurve(mx(sd, P(x, y0)), mx(sd, P(x + [-0.8, 0.6, -0.4, 0.9][i], hemY - 0.2)), (i % 2 ? 1.1 : -0.9) * sd);
    }, 1.15);
    // 겨드랑이에서 늘어지는 주름
    add(out.panel, chest, (i, sd) =>
      bendCurve(mx(sd, P(UA.x - 0.6, UA.y + 0.8 + i)), mx(sd, P(UA.x - 2.8 - i * 1.3, UA.y + 10 + i * 2.6)), 1.2 * sd),
    );
  }

  const shoulder = sev.shoulder;
  if (shoulder?.status === FIT.TIGHT) {
    // 목옆점 → 겨드랑이 쪽 대각선 당김
    add(out.panel, shoulder, (i, sd) =>
      bendCurve(mx(sd, P(NS.x + 1 + i * 1.2, NS.y + 2.5 + i * 1.5)), mx(sd, P(UA.x - 1.5, UA.y - 2 + i * 1.2)), -1.2 * sd),
    );
  } else if (shoulder?.status === FIT.LOOSE && !structured) {
    // 남는 어깨 천이 겨드랑이 쪽으로 처지는 주름 (어깨 패드가 있으면 천이 서 있어서 생기지 않음)
    add(out.panel, shoulder, (i, sd) =>
      bendCurve(mx(sd, P(lerp(NS.x, Math.abs(SP.x), 0.45) + i * 1.2, NS.y + 3 + i)), mx(sd, P(UA.x - 1.5, UA.y + 1 + i * 1.5)), 1.4 * sd),
    );
  }

  // soft 어깨가 팔 위로 흘러내리면 솔기 바로 아래 작은 처짐 주름
  if (!structured && dropD > 1) {
    const drape = { severity: clamp(dropD / 6, 0.2, 1) };
    for (let i = 0; i < 1 + Math.round(drape.severity * 2); i++) {
      for (const sd of sides) {
        const a = L.armEdge(tStart + 0.8 + i * 1.6, sd, true, sleeveHalf(tStart + 0.8 + i * 1.6) * 0.92);
        const b = L.armEdge(tStart + 3.2 + i * 2.2, sd, true, sleeveHalf(tStart + 3.2 + i * 2.2) * -0.15);
        out.sleeves.push({ d: bendCurve(a, b, 0.9 * sd), opacity: r2(0.3 + 0.3 * drape.severity), width: 0.9 });
      }
    }
  }

  const sw = sev.sleeveWidth;
  if (sw?.status === FIT.TIGHT) {
    add(out.sleeves, sw, (i, sd) => {
      const t1 = lerp(tStart, tc, 0.15 + 0.18 * i);
      const a = L.armEdge(t1, sd, true, sleeveHalf(t1) * 0.85);
      const b = L.armEdge(Math.min(t1 + 3.5, tc), sd, false, sleeveHalf(t1) * 0.8);
      return bendCurve(a, b, -0.8 * sd);
    });
  } else if (sw?.status === FIT.LOOSE) {
    add(out.sleeves, sw, (i, sd) => {
      const o = (-0.5 + (i + 0.5) / count(sw)) * 1.2;
      const a = L.armEdge(tStart + 2.5, sd, true, sleeveHalf(tStart + 2.5) * o);
      const b = L.armEdge(tc - 0.4, sd, true, sleeveHalf(tc) * o * 1.1);
      return bendCurve(a, b, (i % 2 ? 0.6 : -0.6) * sd);
    });
  }

  const len = sev.length;
  if (len?.status === FIT.LOOSE) {
    add(out.panel, len, (i, sd) => {
      const x = gX * [0.2, 0.62, 0.42, 0.84][i];
      const y0 = hemY - 5 - len.severity * 5 - JITTER[i] * 3;
      return bendCurve(mx(sd, P(x, y0)), mx(sd, P(x + 0.3, hemY - 0.2)), 0.8 * sd);
    });
  }

  const sl = sev.sleeveLength;
  if (sl?.status === FIT.LOOSE) {
    if (fit.sleeveType === 'long') {
      // 긴 소매가 손목에서 겹쳐 쌓이는 주름
      add(out.sleeves, sl, (i, sd) => {
        const t = tc - 1.8 - i * 2.2;
        return quad(L.armEdge(t, sd, true, sleeveHalf(t) * 0.75), L.armEdge(t + 0.9, sd, true, 0), L.armEdge(t, sd, false, sleeveHalf(t) * 0.75));
      });
    } else {
      add(out.sleeves, sl, (i, sd) => {
        const o = (-0.5 + (i + 0.5) / count(sl)) * 1.3;
        const a = L.armEdge(tc - 4 - sl.severity * 3, sd, true, sleeveHalf(tc) * o);
        const b = L.armEdge(tc - 0.3, sd, true, sleeveHalf(tc) * o);
        return bendCurve(a, b, 0.4 * sd);
      });
    }
  }
  return out;
}

// ───────── 핏 라벨 ─────────

/** 라벨 글자 폭 추정 (em 단위): 한글 1, 공백 0.32, 그 외 0.6 */
export function textEm(text) {
  let em = 0;
  for (const ch of text) em += ch === ' ' ? 0.32 : ch.charCodeAt(0) >= 0xac00 ? 1 : 0.6;
  return em;
}

/**
 * 부위별 라벨 위치. 어깨·소매통·소매길이는 오른쪽, 가슴·총장은 왼쪽 칸에 세우고 겹치지 않게 아래로 밀어냄.
 * @param options { fontSize }: viewBox 단위(cm) 글자 크기. 화면에서 12px 이상이 되도록 컴포넌트가 계산해서 넘김
 * @returns Array<{ part, status, text, fontSize, anchor:{x,y}, box:{x,y,width,height}, leader }>
 */
export function fitLabels(shapes, fit, { fontSize = 3.4 } = {}) {
  if (!fit) return [];
  const F = shapes.frame;
  const { L, SP, UA, hemY, tStart, tc, sleeveHalf, sideAt } = F;
  const chestY = Math.max(UA.y + 2, L.chestY);
  const midT = (tStart + tc) / 2;
  const anchors = {
    shoulder: { side: 1, ...SP },
    sleeveWidth: { side: 1, ...L.armEdge(midT, 1, true, sleeveHalf(midT)) },
    sleeveLength: { side: 1, ...F.cuffs[0].CO },
    chest: { side: -1, x: -sideAt(chestY), y: chestY },
    length: { side: -1, x: -sideAt(hemY), y: hemY },
  };
  const boxH = fontSize * 1.7;
  const gap = boxH + 1.2;
  const padX = fontSize * 0.55;
  // 라벨 칸은 팔·손 바깥에서 시작
  const handTip = L.armPoint(L.armLength + L.handL, 1);
  const columnX = Math.max(56, handTip.x + L.armHalf(L.armLength) + 4, Math.abs(SP.x) + 6);

  const items = fit.parts
    .filter((p) => anchors[p.part])
    .map((p) => ({ part: p.part, status: p.status, text: p.tag, anchor: anchors[p.part] }));

  for (const side of [1, -1]) {
    const col = items.filter((it) => it.anchor.side === side).sort((a, b) => a.anchor.y - b.anchor.y);
    let prev = -Infinity;
    for (const it of col) {
      it.y = Math.max(it.anchor.y, prev + gap);
      prev = it.y;
    }
  }

  return items.map((it) => {
    const { side, x, y } = it.anchor;
    const width = textEm(it.text) * fontSize + padX * 2;
    const boxX = side > 0 ? columnX : -columnX - width;
    const elbowX = side * (columnX - 3);
    return {
      part: it.part,
      status: it.status,
      text: it.text,
      fontSize: r2(fontSize),
      anchor: { x: r2(x), y: r2(y) },
      box: { x: r2(boxX), y: r2(it.y - boxH / 2), width: r2(width), height: r2(boxH) },
      leader: `${r2(x)},${r2(y)} ${r2(elbowX)},${r2(it.y)} ${r2(side * columnX)},${r2(it.y)}`,
    };
  });
}
