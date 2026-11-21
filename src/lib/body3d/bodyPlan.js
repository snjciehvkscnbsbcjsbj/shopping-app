// 치수 + 체형 축 → 3D 마네킹 설계도(SDF 도형 목록). 모든 크기·위치는 치수와 체형 단계에서 계산.
// 좌표: cm, 바닥 y=0, 위 +y, 앞 +z, 옆 +x. 도형은 오른쪽(x ≥ 0)에만 두고 |x|로 거울상(sdf.js).
//
// 몸통은 높이별 수퍼타원 단면을 쌓은 로프트로 만들고, 그 위에 근육 덩어리를 smooth union으로 붙임.
// 단면 크기는 둘레(가슴·허리)와 앞뒤 두께(가슴 두께·배 두께)로 정함:
//   같은 둘레에서 두께가 작으면 납작하고 넓은 타원, 크면 둥근 통 → 옆모습이 확연히 달라짐.
import { ellipsoid, roundCone, roundBox, loft, custom, loftSectionAt, OP_SUB, evalList, rayExit, rotationMatrix, mat3mul } from './sdf.js';
import { probeSection, polarPerimeter, sliceList } from './measure.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const along = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const DEG = 180 / Math.PI;

/** 'low'|'normal'|'high' 같은 단계 → −1 / 0 / +1 */
const level = (value, low, high) => (value === high ? 1 : value === low ? -1 : 0);

export function shapeLevels(shape = {}) {
  return {
    female: shape.gender === 'female',
    fat: level(shape.bodyFat, 'lean', 'chubby'),
    depth: level(shape.torsoDepth, 'thin', 'thick'),
    mus: level(shape.muscleMass, 'low', 'muscular'),
  };
}

// ───────── 단면: 둘레 + 앞뒤 두께 → 가로 반폭 ─────────

/** 반폭 a, 반깊이 b, 지수 n인 수퍼타원 둘레(수치 적분) */
export function superEllipsePerimeter(a, b, n, samples = 96) {
  let len = 0;
  let px = a, pz = 0;
  for (let i = 1; i <= samples; i++) {
    const t = (i / samples) * (Math.PI / 2);
    const x = a * Math.cos(t) ** (2 / n);
    const z = b * Math.sin(t) ** (2 / n);
    len += Math.hypot(x - px, z - pz);
    px = x; pz = z;
  }
  return len * 4;
}

/**
 * 둘레·앞뒤 두께로 몸통 단면을 정함.
 * @param circ        둘레(cm)
 * @param depth       앞뒤 두께(cm). 둘레로 가능한 범위(납작 ~ 원)로 자름
 * @param frontShare  두께 중 앞쪽(척추선 기준 +z) 비율
 * @param n           단면 지수(2 = 타원, 클수록 각진 통)
 * @returns {{ a, f, b, n, depth, circ }}  a 가로 반폭, f 앞 깊이, b 뒤 깊이
 */
export function torsoSection(circ, depth, { frontShare = 0.5, n = 2, nominalRatio = null, excessFront = 0.5 } = {}) {
  const dMax = (circ / Math.PI) * 0.98; // 거의 원
  const dMin = circ * 0.16;
  const d = clamp(depth, dMin, dMax);
  // 표준 두께(둘레 × nominalRatio)를 넘는(모자란) 만큼은 excessFront 비율로 앞쪽에 반영
  // (흉곽이 발달하면 등보다 가슴이 앞으로 나옴)
  const nominal = nominalRatio ? clamp(circ * nominalRatio, dMin, dMax) : d;
  const f = clamp(nominal * frontShare + (d - nominal) * excessFront, d * 0.25, d * 0.75);
  const b = d - f;
  const per = (a) => (superEllipsePerimeter(a, f, n) + superEllipsePerimeter(a, b, n)) / 2;
  let lo = d * 0.2, hi = circ / 2;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (per(mid) < circ) lo = mid;
    else hi = mid;
  }
  return { a: (lo + hi) / 2, f, b, n, depth: d, circ };
}

/** 엉덩이둘레 추정(치수 표에는 없음): 가슴·허리 둘레에서 */
export function estimateHipCirc(body, lv) {
  const base = lv.female ? 0.42 * body.chestCirc + 0.82 * body.waistCirc : 0.55 * body.chestCirc + 0.5 * body.waistCirc;
  return base + (lv.female ? 2 : 0) + 1.5 * Math.max(lv.fat, 0);
}

// ───────── 기준점 ─────────

export function bodyLandmarks(body, height, shape = {}) {
  const lv = shapeLevels(shape);
  const H = height;
  const headH = body.headRatio * H;
  const chin = H - headH;
  const neckBase = chin - 0.025 * H; // 목뒤점(경추)
  const shoulder = neckBase - 0.024 * H; // 어깨 끝점 높이
  const chest = neckBase - 0.4 * body.torsoLength; // 젖꼭지 높이
  const armpit = chest + 3.5;
  const waist = neckBase - body.torsoLength;
  const belly = waist - 1.5; // 배 두께를 재는 높이(배꼽 근처)
  const crotch = 0.465 * H;
  const hip = Math.max(crotch + 0.04 * H, Math.min(waist - 7, crotch + 0.06 * H));
  const knee = 0.285 * H;
  const ankle = 0.045 * H;
  return { H, headH, chin, neckBase, shoulder, chest, armpit, waist, belly, crotch, hip, knee, ankle, lv };
}

// ───────── 설계도 ─────────

/**
 * @param body   치수 { shoulderWidth, chestCirc, waistCirc, armCirc, armLength, torsoLength, chestDepth, bellyDepth, headRatio }
 * @param height 키(cm)
 * @param shape  { gender, bodyFat, torsoDepth, muscleMass }
 * @returns 설계도: { prims(몸 전체), torsoPrims(옷 몸판용), armPrims(소매용), L(기준점), sections, arm, defK, ... }
 */
export function buildBodyPlan(body, height, shape = {}) {
  // 근육 덩어리와 smooth union이 단면 밖으로 부피를 더하므로, 만든 몸의 가슴·허리 둘레를 실제로 재서
  // 치수와 같아지도록 로프트 가로 폭만 보정(앞뒤 두께는 그대로 = 치수)
  // 두께도 같은 방식: 앞 끝·뒤 끝을 재서 목표 단면(f, b)과의 차이만큼 로프트·근육 배치를 함께 옮김
  const cal = { chest: 0, belly: 0, chestF: 0, chestB: 0, bellyF: 0, bellyB: 0 };
  let plan = composePlan(body, height, shape, cal);
  for (let it = 0; it < 4; it++) {
    const m = measureCircumferences(plan);
    const dc = measureDepthAt(plan, plan.L.chest);
    const db = measureDepthAt(plan, plan.L.belly);
    const t = plan.targets;
    const err = {
      chest: body.chestCirc - m.chest,
      belly: body.waistCirc - m.belly,
      chestF: t.chest.f - dc.front,
      chestB: t.chest.b + dc.back,
      bellyF: t.belly.f - db.front,
      bellyB: t.belly.b + db.back,
    };
    if (Object.values(err).every((e) => Math.abs(e) < 0.3)) break;
    cal.chest += err.chest / 3.4;
    cal.belly += err.belly / 3.4;
    for (const key of ['chestF', 'chestB', 'bellyF', 'bellyB']) cal[key] += err[key];
    plan = composePlan(body, height, shape, cal);
  }
  plan.calibration = { ...cal };
  return plan;
}

/** 둘레를 잴 때 빼는 도형(줄자는 겨드랑이 아래로 지나감) */
const NOT_IN_GIRTH = new Set(['deltoid', 'shoulderCap']);

/** 만든 몸의 가슴·허리(배) 높이 둘레(줄자처럼 오목한 곳은 건너뜀) */
export function measureCircumferences(plan) {
  const list = plan.torsoPrims.filter((p) => !NOT_IN_GIRTH.has(p.tag));
  const at = (y) => {
    const zc = (plan.frontAt(y) + plan.backAt(y)) / 2;
    return polarPerimeter(probeSection(list, y, zc, plan.halfAt(y)));
  };
  return { chest: at(plan.L.chest), belly: at(plan.L.belly) };
}

function composePlan(body, height, shape, cal) {
  const L = bodyLandmarks(body, height, shape);
  const { female, fat, depth, mus } = L.lv;
  const H = height;
  const s = H / 174; // 치수와 무관한 구조물(손·발·얼굴)의 크기 배율
  const fatUp = Math.max(fat, 0);
  const musUp = Math.max(mus, 0);

  // 근육 윤곽: 근육량↑ → 덩어리 크고 섞임 폭 작게(선명), 체지방↑ → 섞임 폭 크게(흐림)·덩어리 묻힘
  const defK = clamp(1.3 + 1.0 * fat - 0.35 * mus + (female ? 0.6 : 0), 0.55, 3.2);
  const pop = (1 + 0.55 * mus) * (fat > 0 ? 0.5 : fat < 0 ? 1.2 : 1) * (female ? 0.45 : 1);

  // 목표 단면
  const chestSec0 = torsoSection(body.chestCirc, body.chestDepth, { frontShare: female ? 0.56 : 0.5, n: 2, nominalRatio: female ? 0.25 : 0.24, excessFront: 0.8 });
  const chestSec = { ...chestSec0, a: chestSec0.a + cal.chest, f: chestSec0.f + cal.chestF, b: chestSec0.b + cal.chestB };
  const lordosis = female ? 2.6 : 2.0; // 허리 뒤쪽이 견갑보다 앞으로 들어간 정도(척추 S라인)
  const bellySecRaw = torsoSection(body.waistCirc, body.bellyDepth, { frontShare: 0.5, n: 2 });
  // 배 단면: 뒤(허리)는 가슴 뒤보다 lordosis만큼 앞, 나머지 두께는 앞(배)
  const bellyBack = chestSec0.b - lordosis;
  const bellyTarget = { ...bellySecRaw, b: Math.min(bellyBack, bellySecRaw.depth * 0.6) };
  bellyTarget.f = bellySecRaw.depth - bellyTarget.b;
  const bellySec = { ...bellyTarget, a: bellySecRaw.a + cal.belly, f: bellyTarget.f + cal.bellyF, b: bellyTarget.b + cal.bellyB };
  const hipCirc = estimateHipCirc(body, L.lv);
  const hipDepth = hipCirc * (female ? 0.27 : 0.25) * (1 + 0.03 * depth);
  const hipSecRaw0 = torsoSection(hipCirc, hipDepth, { frontShare: 0.45, n: 2 });
  // 엉덩이 근육·허벅지가 옆으로 더해지므로 로프트 폭은 조금 좁게
  const hipSecRaw = { ...hipSecRaw0, a: hipSecRaw0.a * (female ? 0.96 : 0.92) };
  const hipBack = chestSec0.b + (female ? 1.4 : -0.4) + 0.6 * fatUp;
  const hipSec = { ...hipSecRaw, b: Math.min(hipBack, hipSecRaw.depth * 0.62) };
  hipSec.f = hipSecRaw.depth - hipSec.b;
  // 골반 앞(아랫배)은 배보다 앞으로 나오지 않게, 남는 두께는 엉덩이(뒤)로
  const hipFrontMax = bellyTarget.f * 0.95;
  // 통통하면 아랫배가 골반 앞까지 이어져 내려옴(배 아래 단차가 급하지 않게)
  if (fatUp > 0) hipSec.f = Math.max(hipSec.f, bellyTarget.f * 0.85);
  if (hipSec.f > hipFrontMax) {
    hipSec.b = Math.min(hipSec.b + hipSec.f - hipFrontMax, chestSec0.b + (female ? 2.4 : 0.4) + 0.6 * fatUp);
    hipSec.f = hipFrontMax;
  }

  const neckR = (female ? body.chestCirc * 0.058 : body.chestCirc * 0.062) * (1 + 0.07 * musUp + 0.05 * fatUp);
  const shX = body.shoulderWidth / 2;
  const armR = body.armCirc / (2 * Math.PI);

  // 근육이 단면 밖으로 튀어나오는 양 → 로프트는 그만큼 안쪽으로(측정 두께 = 치수)
  const pecPop = female ? 0 : 0.9 * pop + 0.2;
  const absPop = female ? 0.2 : 0.45 * pop;
  const glutePop = 1.3 + 0.2 * mus;
  const bustDepth = female ? clamp(3.2 + 0.25 * (chestSec.f - 9) + 0.8 * fatUp, 2.4, 6.5) : 0;

  const C = chestSec, B = bellySec, P = hipSec;
  const sections = [
    // 사타구니 아래: 그릇 모양으로 오므려 허벅지 속으로 사라지게(평평한 바닥선이 안 보이게)
    { y: L.crotch - 6, a: P.a * 0.42, f: P.f * 0.3, b: P.b * 0.35, n: 2 },
    { y: L.crotch - 2, a: P.a * 0.72, f: P.f * 0.5, b: P.b * 0.55, n: 2 },
    { y: L.crotch + 1.5, a: P.a * 0.95, f: P.f * 0.78, b: P.b * 0.92, n: 2 },
    { y: L.hip, a: P.a, f: P.f, b: P.b - glutePop, n: 2 },
    { y: lerp(L.hip, L.waist, 0.3), a: lerp(P.a, B.a, 0.3) * (1 + 0.02 * fatUp), f: lerp(P.f, B.f, 0.45) + 0.4 * fatUp, b: lerp(P.b - glutePop, B.b, 0.4), n: 2 },
    { y: lerp(L.hip, L.waist, 0.62), a: lerp(P.a, B.a, 0.78) * (1 + 0.02 * fatUp), f: lerp(P.f, B.f, 0.8) + 0.6 * fatUp, b: lerp(P.b - glutePop, B.b, 0.8), n: 2 },
    { y: L.belly, a: B.a, f: B.f - absPop, b: B.b, n: 2 },
    { y: lerp(L.waist, L.chest, 0.5), a: lerp(B.a, C.a, 0.55), f: lerp(B.f - absPop, C.f - pecPop - bustDepth, 0.6) - (female ? 0.4 : 0.2), b: lerp(B.b, C.b, 0.65), n: 2 },
    { y: L.chest - 2.5, a: C.a * 0.985, f: C.f - pecPop - bustDepth - (female ? 0.3 : 0.4), b: C.b * 0.995, n: 2 },
    { y: L.chest, a: C.a, f: C.f - pecPop - bustDepth, b: C.b, n: 2 },
    // 가슴 위쪽은 로프트를 두껍게: 대흉근은 아랫선만 또렷하고 윗선은 자연스럽게 묻힘
    { y: L.armpit, a: C.a * 0.985, f: C.f - pecPop * 0.45 - bustDepth * 0.75, b: C.b * 1.0, n: 2 },
    { y: L.armpit + 4, a: lerp(C.a, shX, 0.2) * 0.92, f: C.f * 0.93 - pecPop * 0.25 - bustDepth * 0.5, b: C.b * 0.99, n: 2 },
    // 어깨 높이는 좁게: 승모근 → 삼각근이 하나의 둥근 곡선이 되게
    { y: L.shoulder - 1.5, a: shX * 0.64, f: C.f * 0.66, b: C.b * 0.84, n: 2, zc: -0.5 },
    { y: L.neckBase - 1.2, a: neckR * 1.6, f: neckR * 0.95, b: neckR * 0.95, n: 2, zc: -1.6 },
    // 목 속으로 오므라드는 윗끝(평평한 선반이 안 보이게)
    { y: L.neckBase + 1.5, a: neckR * 0.8, f: neckR * 0.6, b: neckR * 0.7, n: 2, zc: -1.5 },
  ];
  const torso = loft(sections, { k: 0, tag: 'torso' });
  const frontAt = (y) => { const q = loftSectionAt(torso, y); return q.zc + q.f; };
  const backAt = (y) => { const q = loftSectionAt(torso, y); return q.zc - q.b; };
  const halfAt = (y) => loftSectionAt(torso, y).a;

  /**
   * 근육 덩어리를 로프트 표면 위에 얹음: 높이 y, 정면에서 θ도(+x 쪽으로) 지점에서
   * 얇은 축(rz)을 표면 법선에 맞추고, 표면 밖으로 protrude(cm)만큼만 나오게.
   * roll: 표면 위에서 덩어리를 돌리는 각(도), pitch: 위아래로 기울임
   */
  const onSurface = (y, thetaDeg, radii, protrude, { roll = 0, pitch = 0, ...opts } = {}) => {
    const q = loftSectionAt(torso, y);
    const th = (thetaDeg * Math.PI) / 180;
    const dx = Math.sin(th), dz = Math.cos(th);
    const bz = dz >= 0 ? q.f : q.b;
    const r = 1 / Math.sqrt((dx / q.a) ** 2 + (dz / bz) ** 2);
    const px = r * dx, pz = q.zc + r * dz;
    let nx = px / (q.a * q.a), nz = (pz - q.zc) / (bz * bz);
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    const yaw = Math.atan2(nx, nz) * DEG;
    const M = mat3mul(rotationMatrix(0, yaw, 0), mat3mul(rotationMatrix(pitch, 0, 0), rotationMatrix(0, 0, roll)));
    const inset = radii[2] - protrude;
    return ellipsoid([px - nx * inset, y, pz - nz * inset], radii, { m: M }, opts);
  };

  const prims = [torso];
  const torsoPrims = [torso];
  const armPrims = [];
  const T = (p) => { prims.push(p); torsoPrims.push(p); return p; };
  const A = (p) => { prims.push(p); armPrims.push(p); return p; };
  const O = (p) => { prims.push(p); return p; };
  const k = defK;

  // ── 목·머리
  const hh = L.headH;
  const hz = 0.6; // 머리 중심 z(목이 살짝 앞으로)
  const neckTop = [0, L.chin + 0.14 * hh, hz - 0.12 * hh];
  const neckBot = [0, L.neckBase - 2.5, -1.4];
  T(roundCone(neckBot, neckTop, neckR * 1.04, neckR * 0.93, { k: 2.4, tag: 'neck' }));
  // 흉쇄유돌근: 귀 뒤 → 쇄골 안쪽(목 앞 V자)
  const scmR = (female ? 0.6 : 0.8) * (1 + 0.15 * mus) * s;
  T(roundCone([neckR * 0.72, L.chin + 0.17 * hh, hz - 0.2 * hh], [1.1, L.neckBase - 1.0, neckR * 0.78], scmR * 1.05, scmR * 1.25, { k: 1.4 * (0.7 + 0.3 * k), tag: 'scm' }));
  // 쇄골(가로 능선)
  T(roundCone([1.8, L.neckBase - 3.0, neckR * 0.9], [shX - 3, L.shoulder - 0.6, 0.2], 0.5 * s, 0.45 * s, { k: 2.2, tag: 'clavicle' }));

  const headTop = H;
  O(ellipsoid([0, headTop - 0.42 * hh, hz - 0.03 * hh], [0.335 * hh, 0.42 * hh, 0.41 * hh], [-8, 0, 0], { k: 0, tag: 'cranium' }));
  O(ellipsoid([0, headTop - 0.71 * hh, hz + 0.08 * hh], [0.255 * hh, 0.27 * hh, 0.29 * hh], [12, 0, 0], { k: 0.22 * hh, tag: 'jaw' }));
  O(ellipsoid([0, headTop - 0.93 * hh, hz + 0.26 * hh], [0.1 * hh, 0.06 * hh, 0.08 * hh], [0, 0, 0], { k: 0.08 * hh, tag: 'chin' }));
  O(ellipsoid([0.12 * hh, headTop - 0.86 * hh, hz + 0.12 * hh], [0.12 * hh, 0.07 * hh, 0.14 * hh], [0, 25, 0], { k: 0.08 * hh, tag: 'jawline' }));
  // 이마·눈썹뼈(은은하게), 광대
  O(ellipsoid([0.06 * hh, headTop - 0.47 * hh, hz + 0.31 * hh], [0.15 * hh, 0.045 * hh, 0.07 * hh], [0, 0, -6], { k: 0.09 * hh, tag: 'brow' }));
  O(ellipsoid([0.16 * hh, headTop - 0.62 * hh, hz + 0.26 * hh], [0.07 * hh, 0.05 * hh, 0.07 * hh], [0, 0, 0], { k: 0.07 * hh, tag: 'cheek' }));
  // 코
  O(ellipsoid([0, headTop - 0.6 * hh, hz + 0.4 * hh], [0.05 * hh, 0.13 * hh, 0.06 * hh], [-20, 0, 0], { k: 0.05 * hh, tag: 'nose' }));
  O(ellipsoid([0, headTop - 0.69 * hh, hz + 0.405 * hh], [0.075 * hh, 0.035 * hh, 0.045 * hh], [0, 0, 0], { k: 0.035 * hh, tag: 'noseTip' }));
  // 눈두덩(얕게 파임), 입술(살짝)
  O(ellipsoid([0.13 * hh, headTop - 0.535 * hh, hz + 0.365 * hh], [0.07 * hh, 0.038 * hh, 0.03 * hh], [0, 0, 0], { op: OP_SUB, k: 0.06 * hh, tag: 'eye' }));
  O(ellipsoid([0, headTop - 0.785 * hh, hz + 0.355 * hh], [0.075 * hh, 0.022 * hh, 0.035 * hh], [0, 0, 0], { k: 0.03 * hh, tag: 'lips' }));
  // 귀(단순화)
  O(ellipsoid([0.33 * hh, headTop - 0.56 * hh, hz - 0.04 * hh], [0.035 * hh, 0.11 * hh, 0.065 * hh], [0, -15, 0], { k: 0.03 * hh, tag: 'ear' }));

  // ── 승모근: 목옆 → 어깨로 흘러내리는 능선, 등 위쪽
  const trapH = (female ? 1.4 : 1.9 + 0.9 * mus) * s;
  const trapLen = (shX - neckR) * 0.62;
  T(ellipsoid([neckR + trapLen * 0.62, L.neckBase - 2.6, -2.4], [trapLen * 1.1, trapH, 3.0 + 0.5 * mus], [0, 0, -22], { k: 3.6, tag: 'trapUpper' }));
  // (등 가운데 승모근은 로프트의 등 곡선으로 충분 — 따로 덩어리를 두면 방패처럼 튀어나옴)

  // ── 삼각근(둥글게, 뾰족한 곳 없게): 어깨 관절을 덮는 큰 타원체 + 어깨 위 둥근 캡, 섞임 폭을 크게
  const J = [shX - armR * 0.75, L.shoulder - armR * 0.75, 0.2]; // 어깨 관절
  const upperAngle = 8 / DEG, foreAngle = 11 / DEG;
  const upperLen = body.armLength * 0.53;
  const foreLen = body.armLength * 0.45;
  const E = add(J, [Math.sin(upperAngle) * upperLen, -Math.cos(upperAngle) * upperLen, -0.6]);
  const Wr = add(E, [Math.sin(foreAngle) * foreLen, -Math.cos(foreAngle) * foreLen, 1.6]);
  const delt = armR * (1 + 0.1 * mus + 0.04 * fat);
  T(ellipsoid([shX - armR * 0.95, L.shoulder - armR * 0.5, 0], [armR * 0.95, armR * 0.7, armR * 1.0], [0, 0, -16], { k: 4.0, tag: 'shoulderCap' }));
  // 물방울형: 어깨 위는 둥글게 덮고 아래는 팔 바깥으로 가늘게 흘러내림
  T(ellipsoid(add(J, [armR * 0.05, -armR * 0.85, 0.2]), [delt * 0.86, delt * 2.0, delt * 1.06], [0, 0, 7], { k: 3.8, tag: 'deltoid' }));

  // ── 대흉근(넓고 납작한 판, 아래 가장자리가 또렷) / 여성 가슴
  if (!female) {
    // 넓고 납작한 판: 아랫선은 흉골(낮음) → 겨드랑이(높음) 사선
    T(onSurface(L.chest + 2.6, 31, [C.a * 0.44 * (1 + 0.05 * mus), 5.6 * s * (1 + 0.05 * mus), 2.8], pecPop, { roll: 18, pitch: -14, k: 1.0 * k, tag: 'pec' }));
  } else {
    // 가슴: 윗부분은 흉곽에 묻히고 아래가 둥글게(pitch −), 섞임 폭 크게
    const br = 4.4 + 0.012 * body.chestCirc + 0.6 * fatUp;
    T(onSurface(L.chest + 0.4, 27, [br * 1.15, br * 1.05, bustDepth + br * 0.35], bustDepth, { roll: 8, pitch: -12, k: 3.2, tag: 'bust' }));
  }

  // ── 복근 6팩 + 가운데 선(|x| 접힘으로 생기는 홈), 복사근
  const absTop = L.chest - 7.5 * s, absBot = L.waist + 2.5;
  const rows = 3;
  const absW = 2.4 * s * (1 + 0.06 * mus), absRz = 1.0 + absPop;
  // 여성은 근육질일 때만 복근 윤곽(그 외엔 매끈한 배)
  if (!female || mus > 0) {
    for (let r = 0; r < rows; r++) {
      const y = lerp(absTop, absBot, r / (rows - 1 || 1));
      const ry = ((absTop - absBot) / (rows - 1)) * 0.52;
      T(onSurface(y, 11, [absW, ry, absRz], absPop, { roll: -4 + r * 2, k: female ? 2.0 : 0.7 * k, tag: 'abs' }));
    }
    T(onSurface(L.waist - 5.5 * s, 10, [absW * 1.1, 4.0 * s, absRz], absPop * 0.5, { roll: 6, k: female ? 2.4 : 1.5 * k, tag: 'absLow' }));
  }
  if (!female) T(onSurface(lerp(L.waist, L.chest, 0.2), 62, [3.4, 7.5 * s, 1.8], 0.35 * pop, { roll: -12, k: 2.0 * k, tag: 'oblique' }));

  // ── 등: 광배근(겨드랑이 뒤 → 허리, V자), 견갑, 척추세움근(가운데 홈)
  T(onSurface(L.chest - 5, 124, [5.6, 12 * s, 2.4], (female ? 0.3 : 0.6) + 0.45 * mus, { roll: -22, k: 2.6 * k, tag: 'lat' }));
  T(onSurface(L.chest + 4.5, 150, [4.6 * s, 5.8 * s, 1.8], 0.25 + 0.35 * pop, { roll: -15, k: 2.6 * k, tag: 'scapula' }));
  const esY = lerp(L.waist, L.chest, 0.35);
  T(onSurface(esY, 168, [2.0 * s * (1 + 0.1 * mus), 9 * s, 1.4], 0.25 + 0.4 * pop, { k: 1.5 * k, tag: 'erector' }));

  // ── 체지방: 옆구리 살, 아랫배(부드럽게 크게)
  if (fatUp > 0) {
    T(onSurface(L.waist - 4, 95, [5.2, 5.2, 2.6], 1.6, { k: 3.5, tag: 'loveHandle' }));
    T(onSurface(lerp(L.hip, L.waist, 0.5), 0, [B.a * 0.9, 9 * s, 4.5], 0.5, { k: 7, tag: 'bellyFat' }));
  }

  // ── 엉덩이: 허리선 아래에서 시작해 사타구니 높이까지. 뒤 끝 = 엉덩이 단면 목표 뒤 깊이
  // 높이는 허리-골반 간격에 맞춤(여성은 간격이 짧아 그대로 두면 허리선에 띠가 생김)
  const gluteRy = clamp(0.8 * (L.waist - L.hip), 5.5 * s, 7.8 * s);
  T(onSurface(L.hip - 2.0, 150, [P.a * 0.5, gluteRy, 3.6 + 0.3 * fatUp], glutePop, { roll: 12, k: 3.4 * (female ? 1.3 : 1), tag: 'glute' }));

  // ── 팔
  const ua = [Math.sin(upperAngle), -Math.cos(upperAngle), 0];
  const upperMid = along(J, E, 0.45);
  A(roundCone(J, E, armR * 0.95, armR * 0.64, { k: 0, tag: 'upperArm' }));
  const bic = armR * (0.6 + 0.08 * mus + 0.04 * fat);
  A(ellipsoid(add(upperMid, [0, -1, armR * 0.36]), [bic * 1.0, upperLen * 0.25, bic], [0, 0, upperAngle * DEG], { k: 1.0 * k, tag: 'bicep' }));
  A(ellipsoid(add(along(J, E, 0.38), [armR * 0.08, 0, -armR * 0.36]), [armR * 0.64, upperLen * 0.3, armR * 0.58], [0, 0, upperAngle * DEG], { k: 1.1 * k, tag: 'tricep' }));
  A(ellipsoid(add(E, [0.2, 0.4, -armR * 0.46]), [armR * 0.4, armR * 0.48, armR * 0.38], [0, 0, 0], { k: 1.4, tag: 'elbow' }));
  A(roundCone(E, Wr, armR * 0.64, armR * 0.5, { k: 1.4, tag: 'forearm' }));
  const fore = armR * (0.7 + 0.06 * mus);
  const foreRot = [-(Math.atan2(Wr[2] - E[2], E[1] - Wr[1])) * DEG, 0, foreAngle * DEG];
  A(ellipsoid(add(along(E, Wr, 0.27), [0.3, 0, 0.35]), [fore * 1.0, foreLen * 0.28, fore * 0.95], foreRot, { k: 1.2 * k, tag: 'forearmMuscle' }));
  // 손목: 앞뒤(엄지~새끼 방향)로 넓은 타원
  A(ellipsoid(along(E, Wr, 0.97), [armR * 0.42, 1.8 * s, armR * 0.6], foreRot, { k: 1.5, tag: 'wrist' }));

  // ── 손: 손바닥이 허벅지를 향함(엄지 앞). 손가락은 붙은 형태 + 얕은 홈, 끝은 살짝 안으로 굽음
  const fd = mul(sub(Wr, E), 1 / foreLen);
  const handRot = [foreRot[0] - 4, 0, foreAngle * DEG + 2];
  const fingRot = [handRot[0] - 3, 0, handRot[2] - 9];
  O(ellipsoid(add(Wr, add(mul(fd, 4.8 * s), [-0.3, 0, 0.3])), [1.45 * s, 4.6 * s, 3.9 * s], handRot, { k: 1.5, tag: 'palm' }));
  const fingC = add(Wr, add(mul(fd, 11.8 * s), [-0.9, 0, -0.1]));
  O(ellipsoid(fingC, [1.0 * s, 4.7 * s, 3.4 * s], fingRot, { k: 1.4, tag: 'fingers' }));
  for (const zo of [-1.55, 0, 1.55]) {
    O(ellipsoid(add(fingC, [0.95 * s, -1.0 * s, zo * s]), [0.35 * s, 3.0 * s, 0.13], fingRot, { op: OP_SUB, k: 0.3, tag: 'fingerGroove' }));
  }
  O(roundCone(add(Wr, add(mul(fd, 2.8 * s), [-0.5, 0, 2.7 * s])), add(Wr, add(mul(fd, 8.6 * s), [-1.5, 0, 3.6 * s])), 1.25 * s, 0.85 * s, { k: 1.4, tag: 'thumb' }));

  // ── 다리
  const thighR = hipCirc * (female ? 0.098 : 0.091) * (1 + 0.04 * fat + 0.03 * mus);
  const kneeR = 5.0 * s * (1 + 0.04 * fat);
  const calfR = 5.5 * s * (1 + 0.05 * fat + 0.06 * mus) * (female ? 0.95 : 1);
  const ankleR = 2.9 * s;
  const HJ = [P.a * 0.5, L.crotch + 0.045 * H, 0.6];
  const K = [8.4 * s * (female ? 0.9 : 1), L.knee, 1.2];
  const An = [8.0 * s * (female ? 0.9 : 1), L.ankle, -0.8];
  const thighLen = HJ[1] - K[1];
  const legRot = [0, 0, -Math.atan2(HJ[0] - K[0], thighLen) * DEG];
  // 허벅지 캡슐 윗끝(반구)이 골반 옆으로 띠처럼 튀어나오지 않게 관절보다 조금 아래에서 시작
  O(roundCone(add(HJ, [-0.4, -thighR * 0.55, 0]), K, thighR, kneeR, { k: 2.4, tag: 'thigh' }));
  O(ellipsoid(add(along(HJ, K, 0.45), [0.3, 0, thighR * 0.36]), [thighR * 0.72, thighLen * 0.33, thighR * 0.58], legRot, { k: 1.6 * k, tag: 'quad' }));
  O(ellipsoid(add(K, [-2.2 * s, 6.5 * s, 1.4]), [2.4 * s, 3.8 * s, 2.2], legRot, { k: 1.6 * k, tag: 'vastusMedialis' }));
  O(ellipsoid(add(along(HJ, K, 0.5), [0, 0, -thighR * 0.4]), [thighR * 0.66, thighLen * 0.34, thighR * 0.54], legRot, { k: 1.8 * k, tag: 'hamstring' }));
  O(ellipsoid(add(along(HJ, K, 0.25), [-thighR * 0.4, 0, 0]), [thighR * 0.55, thighLen * 0.26, thighR * 0.6], legRot, { k: 2.0 * k, tag: 'adductor' }));
  if (female) O(ellipsoid(add(along(HJ, K, 0.2), [thighR * 0.35, 0, -0.5]), [thighR * 0.7, thighLen * 0.25, thighR * 0.7], legRot, { k: 3, tag: 'hipFat' }));
  // 무릎(슬개골)
  O(ellipsoid(add(K, [0, 0.6, kneeR * 0.8]), [2.0 * s, 2.4 * s, 1.1], [0, 0, 0], { k: 1.5, tag: 'patella' }));
  // 정강이·종아리
  O(roundCone(K, An, kneeR * 0.92, ankleR, { k: 1.8, tag: 'shin' }));
  const calfLen = K[1] - An[1];
  O(ellipsoid(add(along(K, An, 0.3), [-1.2 * s, 0, -calfR * 0.46]), [calfR * 0.62, calfLen * 0.2, calfR * 0.6], [0, 0, 0], { k: 1.4 * k, tag: 'calfIn' }));
  O(ellipsoid(add(along(K, An, 0.27), [1.1 * s, 0, -calfR * 0.4]), [calfR * 0.55, calfLen * 0.18, calfR * 0.54], [0, 0, 0], { k: 1.4 * k, tag: 'calfOut' }));
  O(ellipsoid(add(along(K, An, 0.3), [0.4, 0, kneeR * 0.6]), [1.6 * s, calfLen * 0.25, 1.4 * s], [0, 0, 0], { k: 1.8, tag: 'tibialis' }));
  // 복사뼈
  O(ellipsoid(add(An, [1.6 * s, 0.3, 0]), [1.0 * s, 1.2 * s, 1.1 * s], [0, 0, 0], { k: 1.0, tag: 'malleolusOut' }));
  O(ellipsoid(add(An, [-1.6 * s, 1.0, 0.2]), [1.0 * s, 1.2 * s, 1.1 * s], [0, 0, 0], { k: 1.0, tag: 'malleolusIn' }));

  // ── 발: 뒤꿈치·발등·발가락 윤곽. 바닥(y=0) 아래로 살짝 내려 평평하게 잘림
  const toeOut = 7;
  const footC = (dx, dy, dz) => [An[0] + dx * s + Math.sin(toeOut / DEG) * dz * s, An[1] + dy * s, An[2] + dz * s];
  O(ellipsoid(footC(0, -5.0, -3.4), [2.9 * s, 3.1 * s, 3.4 * s], [0, 0, 0], { k: 1.6, tag: 'heel' }));
  O(ellipsoid(footC(0.4, -5.3, 5.5), [3.7 * s, 2.7 * s, 9.8 * s], [5, toeOut, 0], { k: 2.2, tag: 'footBody' }));
  O(ellipsoid(footC(0.1, -2.6, 3.2), [3.0 * s, 2.6 * s, 6.0 * s], [32, toeOut, 0], { k: 2.0, tag: 'instep' }));
  O(ellipsoid(footC(0.7, -6.5, 14.8), [4.3 * s, 1.5 * s, 3.6 * s], [3, toeOut + 4, 0], { k: 1.3, tag: 'toes' }));
  O(ellipsoid(footC(-1.7, -6.45, 16.6), [1.6 * s, 1.45 * s, 2.2 * s], [0, toeOut, 0], { k: 0.8, tag: 'bigToe' }));
  O(roundBox(footC(-0.5, -5.9, 18.3), [0.06, 1.2 * s, 1.6 * s], 0.1, [0, toeOut, 0], { op: OP_SUB, k: 0.35, tag: 'toeGroove' }));
  O(custom((x, y) => y, [0, -3, -12], [16 * s, 0.5, 30 * s], { op: OP_SUB, k: 0.6, tag: 'floor' }));

  return {
    prims,
    torsoPrims,
    armPrims,
    L,
    sections: { chest: chestSec, belly: bellySec, hip: hipSec, list: sections },
    targets: { chest: chestSec0, belly: bellyTarget },
    torso,
    frontAt,
    backAt,
    halfAt,
    hipCirc,
    neckR,
    armR,
    shX,
    arm: { J, E, W: Wr, upperAngle, foreAngle, upperLen, foreLen, dir: ua },
    leg: { HJ, K, An, thighR },
    defK,
    pop,
  };
}

// ───────── 측정(테스트·옷용) ─────────

/** 몸 SDF */
export function bodySDF(plan) {
  return (x, y, z) => evalList(plan.prims, x, y, z);
}

/**
 * 높이 y에서 실제로 만들어진 몸의 앞 끝·뒤 끝 z와 앞뒤 두께(가로 여러 위치 중 최대).
 * 캘리퍼스로 옆에서 재는 것과 같음. list 기본값은 몸통 도형(팔 제외).
 */
export function measureDepthAt(plan, y, list = plan.torsoPrims) {
  const near = sliceList(list.filter((p) => !NOT_IN_GIRTH.has(p.tag)), y);
  const fn = (x, yy, z) => evalList(near, x, yy, z);
  let front = -Infinity, back = Infinity;
  const a = plan.halfAt(y);
  for (let i = 0; i <= 10; i++) {
    const x = (a * 0.8 * i) / 10;
    const o = [x, y, (plan.frontAt(y) + plan.backAt(y)) / 2];
    if (fn(...o) > 0) continue;
    const tf = rayExit(fn, o, [0, 0, 1], 60, 0.3);
    const tb = rayExit(fn, o, [0, 0, -1], 60, 0.3);
    if (tf != null) front = Math.max(front, o[2] + tf);
    if (tb != null) back = Math.min(back, o[2] - tb);
  }
  return { front, back, depth: front - back };
}

/** 높이 y에서 몸통의 가로 반폭(팔 제외) */
export function measureHalfWidthAt(plan, y, list = plan.torsoPrims) {
  const fn = (x, yy, z) => evalList(list, x, yy, z);
  let best = 0;
  const zc = (plan.frontAt(y) + plan.backAt(y)) / 2;
  for (let i = -4; i <= 4; i++) {
    const o = [0, y, zc + i * 1.5];
    if (fn(...o) > 0) continue;
    const t = rayExit(fn, o, [1, 0, 0], 60, 0.3);
    if (t != null) best = Math.max(best, t);
  }
  return best;
}
