// 상의 실측 + 몸 설계도(meshPlan: MakeHuman 마네킹을 잰 값) → 3D 옷 SDF.
// 몸판: 높이별 몸통 단면(볼록 껍질, 팔 제외)을 여러 방향으로 실측(ray) → 부위별 여유(옷 둘레 − 몸 둘레)만큼 부풀림.
//       팔을 내린 자세라 몸판은 팔 단면에 닿기 전까지만 커지고(팔과 사이가 떨어짐), 소매는 팔 중심선을 따라 팔을 감쌈.
//       가슴 아래로는 천이 위에서 수직으로 떨어지되(hang), 옷 둘레보다 커질 수 없으면 몸 쪽으로 당겨짐.
//       → 흉통이 두꺼우면 가슴이 천을 앞으로 밀고 그 아래(배 앞)에 공간이 생김.
// 앞 기장 들림: 어깨(목옆점)에서 앞·뒤 중심선을 따라 같은 천 길이를 내려갔을 때 밑단 높이 차이(표준 체형 대비).
// 그림용 판정일 뿐이며 fitPredict(핏 예측 로직)는 건드리지 않음.
import { smin, roundCone, roundBox, ellipsoid, evalPrim } from './sdf.js';
import { effectiveSleeveLength, FIT } from '../fitPredict.js';
import { NA, thetaOf, polarPerimeter } from './measure.js';
import { rayHull } from './meshSection.js';

/** 천 두께: 몸에 딱 붙어도 이만큼은 떠 있음(cm) */
export const FABRIC = 0.45;
/** 여유를 둘레 방향으로 나눌 때 각도별 가중치(앞은 가슴에 얹혀 적고, 옆·뒤로 남는 천이 감) */
export function easeWeight(theta) {
  const s = Math.sin(theta);
  return 0.38 + 1.3 * s * s - 0.12 * Math.cos(theta);
}
/**
 * 앞 기장 들림 배율. 중심선(정면·뒤) 호 길이 차이만 재면, 천이 가슴·배의 볼록한 면을 가로 방향으로도
 * 덮느라 더 당겨 올라가는 몫이 빠짐. 양복 패턴의 '앞 기장(밸런스) 보정'이 흉곽 발달·복부 비만 체형에서
 * 2~4cm인 것에 맞춰 잡은 시각화용 값(핏 예측 판정에는 쓰지 않음).
 */
export const FRONT_LIFT_GAIN = 2.5;
/** 앞 기장 들림을 라벨로 보여줄 최소 높이 차(cm) */
export const FRONT_LIFT_LABEL_MIN = 1.5;
const SLICE = 1.0;
/** 하의 위에 상의를 덮을 때 두 천 사이 간격(cm) */
export const UNDERLAY_GAP = 0.2;
/** 어깨 패드: 팔 쪽으로 기우는 각(도)과 끝을 감싸는 둥근 덩어리 반지름(x, y, z cm) */
export const PAD_SLOPE = 9;
export const PAD_CAP_R = [3.0, 2.2, 5.6];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/**
 * 목옆점(HPS)에서 옷 앞·뒤 중심선을 따라 같은 천 길이(총장)만큼 내려갔을 때의 밑단 높이.
 * 총장은 목뒤점에서 재므로 목뒤점~HPS 높이 차를 뺀 길이를 씀.
 */
function hemHeights(plan, slices, totalLength) {
  const nb = plan.L.neckBase;
  const hpsY = nb - 1.2, hpsZ = plan.neckZc - 0.2;
  // 천이 몸을 따라 돌아가는 구간: 앞판은 가슴·배(배꼽 아래 키의 3.5%)까지, 뒤판은 견갑골(가슴 높이)까지.
  // 그 아래로는 수직으로 떨어진다고 봄(등 허리 오목·엉덩이 굴곡은 앞뒤 균형에 넣지 않음)
  // → 들림 = 가슴·배가 천을 앞으로 미는 만큼
  const line = (front) => {
    const yCut = front ? plan.L.belly - 0.035 * plan.L.H : plan.L.chest;
    const pts = [{ y: hpsY, z: hpsZ }];
    let zCut = null;
    for (const sl of slices) {
      if (sl.y >= hpsY - 2.5) continue;
      const z = front ? sl.zc + sl.rg[0] : sl.zc - sl.rg[NA - 1];
      if (sl.y >= yCut) zCut = z;
      pts.push({ y: sl.y, z: sl.y >= yCut || zCut == null ? z : zCut });
    }
    return pts;
  };
  const len = totalLength - (nb - hpsY);
  return { back: heightAtArcLength(line(false), len), front: heightAtArcLength(line(true), len) };
}

/**
 * 몸 중심선 프로필(정면 θ=0, 뒤 θ=π)의 z(y)를 따라 위에서부터 천 길이 len만큼 내려간 높이.
 * pts: [{ y, z }] y 내림차순
 */
function heightAtArcLength(pts, len) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
    if (acc + seg >= len) return lerp(pts[i - 1].y, pts[i].y, (len - acc) / (seg || 1));
    acc += seg;
  }
  return pts[pts.length - 1].y - (len - acc);
}

/**
 * 몸판 극좌표 단면 표 만들기.
 * @returns { slices: [{ y, zc, rb[], rg[], cap[] }], y0, chestEaseOffset }
 */
function buildTorsoProfile(plan, body, garment, hemBottomY, underlay = null) {
  const { L } = plan;
  const yTop = L.neckBase + 3;
  const yBot = hemBottomY - 3;
  const garmentCirc = garment.chestHalf * 2;
  const slices = [];
  for (let y = yTop; y >= yBot - 1e-6; y -= SLICE) slices.push({ y });
  // 1) 몸 단면 실측(볼록 껍질 = 줄자) + 팔까지 거리(옷이 팔을 뚫지 않게, 팔과 몸판 사이가 떨어지게)
  for (const sl of slices) {
    const y = sl.y;
    const yc = clamp(y, L.crotch, L.neckBase);
    sl.zc = (plan.frontAt(yc) + plan.backAt(yc)) / 2;
    const sec = plan.torsoAt(y);
    const armHull = plan.armAt(y);
    sl.rb = new Float32Array(NA);
    sl.cap = new Float32Array(NA).fill(Infinity);
    for (let i = 0; i < NA; i++) {
      const th = thetaOf(i);
      const dx = Math.sin(th), dz = Math.cos(th);
      sl.rb[i] = sec ? rayHull(sec.hull, 0, sl.zc, dx, dz, 'exit') : 0;
      if (armHull.length && th > 0.35 && th < Math.PI - 0.35) {
        const e = rayHull(armHull, 0, sl.zc, dx, dz, 'entry');
        if (e > sl.rb[i]) sl.cap[i] = e - 0.6;
      }
    }
    // 하의를 같이 입으면 하의 바깥면을 '몸'으로 봄 → 상의 밑단이 하의 위로 덮임(넣어 입지 않음)
    const u = underlay?.(y);
    if (u) for (let i = 0; i < NA; i++) sl.rb[i] = Math.max(sl.rb[i], u[i] + UNDERLAY_GAP);
  }
  // 2) 가슴 높이에서 둘레가 옷 둘레가 되도록 여유 δ를 찾음(각도별 가중치 분배)
  const withEase = (sl, delta, ramp = 1) => {
    const rs = new Float32Array(NA);
    for (let i = 0; i < NA; i++) {
      rs[i] = Math.min(sl.rb[i] + FABRIC + delta * ramp * easeWeight(thetaOf(i)), Math.max(sl.cap[i], sl.rb[i] + FABRIC));
    }
    return rs;
  };
  const chestSlice = slices.reduce((best, sl) => (Math.abs(sl.y - L.chest) < Math.abs(best.y - L.chest) ? sl : best));
  let delta = 0;
  if (polarPerimeter(withEase(chestSlice, 0)) < garmentCirc) {
    let lo = 0, hi = 40;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (polarPerimeter(withEase(chestSlice, mid)) < garmentCirc) lo = mid; else hi = mid;
    }
    delta = (lo + hi) / 2;
  }
  // 3) 위(어깨)는 몸을 따라가다 겨드랑이에서 전체 여유, 가슴 아래는 hang(수직 낙하) + 둘레 제한
  let above = null;
  for (const sl of slices) {
    // 어깨 위(1 → 0)에서 겨드랑이(전체 여유)로
    const ramp = 1 - smooth(L.armpit, L.shoulder + 1, sl.y);
    const cling = new Float32Array(NA);
    for (let i = 0; i < NA; i++) cling[i] = sl.rb[i] + FABRIC;
    let rg;
    if (sl.y >= L.chest || !above) {
      rg = withEase(sl, delta, ramp);
    } else {
      const hang = new Float32Array(NA);
      for (let i = 0; i < NA; i++) hang[i] = Math.min(Math.max(cling[i], above[i]), Math.max(sl.cap[i], cling[i]));
      const pc = polarPerimeter(cling);
      const ph = polarPerimeter(hang);
      if (pc >= garmentCirc) rg = cling; // 몸이 옷보다 큼 → 끼어서 붙음
      else if (ph <= garmentCirc) rg = hang;
      else {
        let lo = 0, hi = 1;
        for (let it = 0; it < 20; it++) {
          const mid = (lo + hi) / 2;
          const t = new Float32Array(NA);
          for (let i = 0; i < NA; i++) t[i] = lerp(cling[i], hang[i], mid);
          if (polarPerimeter(t) < garmentCirc) lo = mid; else hi = mid;
        }
        rg = new Float32Array(NA);
        for (let i = 0; i < NA; i++) rg[i] = lerp(cling[i], hang[i], lo);
      }
    }
    sl.rg = rg;
    above = rg;
  }
  // 4) 각도·높이 방향으로 살짝 매끄럽게(측정 잡음 제거)
  for (let pass = 0; pass < 2; pass++) {
    for (const sl of slices) {
      const r = sl.rg, o = Float32Array.from(r);
      for (let i = 0; i < NA; i++) {
        const a = o[Math.max(0, i - 1)], b = o[Math.min(NA - 1, i + 1)];
        r[i] = Math.min(Math.max(sl.rb[i] + FABRIC, 0.25 * a + 0.5 * o[i] + 0.25 * b), Math.max(sl.cap[i], sl.rb[i] + FABRIC));
      }
    }
    for (let j = 1; j < slices.length - 1; j++) {
      const r = slices[j].rg;
      for (let i = 0; i < NA; i++) {
        const v = 0.25 * slices[j - 1].rg[i] + 0.5 * r[i] + 0.25 * slices[j + 1].rg[i];
        // 고른 뒤에도 팔을 뚫지 않게(팔과 몸판 사이 공간 유지)
        r[i] = Math.min(Math.max(slices[j].rb[i] + FABRIC, v), Math.max(slices[j].cap[i], slices[j].rb[i] + FABRIC));
      }
    }
  }
  return { slices, delta, chestSlice };
}

/** 극좌표 단면 표 → 거리 함수(Catmull-Rom 보간). 하의 허리·엉덩이 판(lowerPlan.js)도 같이 씀 */
export function makePolarLoft(slices) {
  const n = slices.length;
  const yTop = slices[0].y;
  const R = new Float32Array(n * NA);
  const ZC = new Float32Array(n);
  const CORR = new Float32Array(n);
  let maxR = 0;
  slices.forEach((sl, j) => {
    ZC[j] = sl.zc;
    for (let i = 0; i < NA; i++) { R[j * NA + i] = sl.rg[i]; maxR = Math.max(maxR, sl.rg[i]); }
  });
  for (let j = 0; j < n; j++) {
    let m = 0;
    for (let i = 0; i < NA; i++) {
      const a = R[Math.max(0, j - 1) * NA + i], b = R[Math.min(n - 1, j + 1) * NA + i];
      const dy = Math.abs(b - a) / (2 * SLICE);
      const r = R[j * NA + i] || 1;
      const dth = Math.abs(R[j * NA + Math.min(NA - 1, i + 1)] - R[j * NA + Math.max(0, i - 1)]) / (2 * (Math.PI / (NA - 1))) / r;
      m = Math.max(m, dy * dy + dth * dth);
    }
    CORR[j] = 1 / Math.sqrt(1 + m);
  }
  const cr = (p0, p1, p2, p3, t) => {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  };
  const at = (j, i) => {
    j = j < 0 ? 0 : j >= n ? n - 1 : j;
    // θ는 0과 π에서 거울 대칭
    if (i < 0) i = -i; else if (i > NA - 1) i = 2 * (NA - 1) - i;
    return R[j * NA + i];
  };
  const fn = (x, y, z) => {
    const u = (yTop - y) / SLICE;
    const j = Math.floor(u), t = u - j;
    const jj = clamp(j, 0, n - 1);
    const zc = lerp(ZC[jj], ZC[clamp(j + 1, 0, n - 1)], clamp(t, 0, 1));
    const dz = z - zc;
    const rho = Math.sqrt(x * x + dz * dz);
    const th = Math.atan2(x, dz); // x ≥ 0 → 0..π
    const v = (th / Math.PI) * (NA - 1);
    const i = Math.floor(v), s = v - i;
    const row = (jr) => cr(at(jr, i - 1), at(jr, i), at(jr, i + 1), at(jr, i + 2), s);
    let r;
    if (u <= 0) r = row(0);
    else if (u >= n - 1) r = row(n - 1);
    else r = Math.max(0, cr(row(j - 1), row(j), row(j + 1), row(j + 2), t));
    const d = (rho - r) * CORR[jj];
    // 위·아래 끝 너머는 닫아 둠(자르는 면이 처리)
    const dy = Math.max(y - yTop, slices[n - 1].y - y);
    return dy > 0 ? Math.max(d, dy) : d;
  };
  return { fn, maxR, yTop, yBot: slices[n - 1].y, R, ZC };
}

/**
 * @param plan     buildBodyPlan 결과
 * @param body     치수
 * @param garment  { shoulderWidth, chestHalf, totalLength, sleeveLength, sleeveWidth }
 * @param opts     { structure: 'soft'|'structured', fit: predictFit 결과, referencePlan: 표준 체형 설계도(앞 기장 들림 기준) }
 */
export function buildGarmentPlan(plan, body, garment, opts = {}) {
  const { L, arm } = plan;
  const zS = plan.shoulderZc;
  const structure = opts.structure === 'structured' ? 'structured' : 'soft';
  const status = Object.fromEntries((opts.fit?.parts ?? []).map((p) => [p.part, p]));

  // ── 길이: 총장은 목뒤점에서 뒤 중심선을 따라 잰 천 길이
  const roughHem = L.neckBase - garment.totalLength - 4;
  const prof = buildTorsoProfile(plan, body, garment, roughHem - 6, opts.underlay ?? null);
  const { slices } = prof;
  const { back: backHemY, front: rawFrontHemY } = hemHeights(plan, slices, garment.totalLength);
  // 표준 체형에서도 앞·뒤 경로 차가 조금 있음 → 옷 패턴은 표준 체형에 맞춰져 있다고 보고 그 차이는 빼고 계산
  let baseLift = 0;
  if (opts.referencePlan) {
    const rp = opts.referencePlan;
    const ref = hemHeights(rp, buildTorsoProfile(rp, body, garment, rp.L.neckBase - garment.totalLength - 10).slices, garment.totalLength);
    baseLift = ref.front - ref.back;
  }
  const frontLift = Math.max(0, rawFrontHemY - backHemY - baseLift) * FRONT_LIFT_GAIN;

  const loftT = makePolarLoft(slices);
  const zFront = (y) => { const sl = nearestSlice(slices, y); return sl.zc + sl.rg[0]; };
  const zBack = (y) => { const sl = nearestSlice(slices, y); return sl.zc - sl.rg[NA - 1]; };
  const hemZb = zBack(backHemY), hemZf = zFront(backHemY);
  /** 밑단 높이: 뒤 → 앞으로 갈수록 frontLift만큼 올라감 */
  const hemY = (z) => backHemY + frontLift * smooth(hemZb + (hemZf - hemZb) * 0.25, hemZf - (hemZf - hemZb) * 0.05, z);

  // ── 어깨·소매
  const gHalf = garment.shoulderWidth / 2;
  const dropD = gHalf - plan.shX; // +: 드롭 숄더(솔기가 팔로 내려감)
  // 몸 어깨 끝점부터 소매 끝까지. 치수 표 팔길이 대비 위치를 마네킹 팔에 옮김(손목에 맞는 소매는 마네킹 손목에서 끝남)
  const armRatio = plan.armLength && body.armLength ? plan.armLength / body.armLength : 1;
  const effSleeve = effectiveSleeveLength(body.shoulderWidth, garment) * armRatio;
  const sleeveR = garment.sleeveWidth / Math.PI; // 소매통 ×2 = 둘레
  const t0 = plan.armR * 0.75; // 어깨 끝점 ~ 관절 높이 차
  const handExtra = 7;
  const tEnd = clamp(effSleeve - t0, 2, arm.wristT + handExtra);
  const short = tEnd < arm.upperLen + 2;
  // 팔 중심선(고리 중심을 이은 선, 팔꿈치 굽힘·벌림 그대로)을 따라감
  const pointAt = (t) => arm.pointAt(t);
  const dirAt = (t) => arm.dirAt(t);
  /** 소매가 팔을 뚫지 않는 최소 반지름(손목까지만. 손은 소매 밖으로 나옴) */
  const armClear = (t) => (t <= arm.wristT ? arm.radiusAt(t) + FABRIC + 0.25 : 0);

  let sleeveStart, sleeveShift = [0, 0, 0], pad = null, padCap = null, seam;
  const wristR = plan.armR * 0.5;
  const cuffR = short ? Math.max(sleeveR * 0.9, plan.armR * 0.75 + FABRIC) : Math.max(wristR + 1.4, sleeveR * 0.45);
  if (structure === 'structured') {
    // 어깨 패드: 목옆점 → 옷 어깨 끝. 구조감(서 있는 판)은 남기되 팔 쪽으로 살짝(PAD_SLOPE°) 기울고,
    // 끝은 둥근 덩어리(타원체)로 말려 내려가 소매와 이어짐(직각 모서리 없음)
    const padY = L.shoulder + plan.armR * 0.12 + 0.6;
    const x0 = plan.neckR + 1.0, x1 = Math.max(gHalf, plan.shX - 1);
    const drop = Math.tan((PAD_SLOPE * Math.PI) / 180);
    const xb = x1 - PAD_CAP_R[0] * 0.7; // 판은 둥근 끝 안쪽까지
    const yAt = (x) => padY - (x - x0) * drop;
    pad = roundBox([(x0 + xb) / 2, yAt((x0 + xb) / 2), zS], [(xb - x0) / 2, 0.55, 5.6], 1.1, [0, 0, -PAD_SLOPE], { k: 0 });
    padCap = ellipsoid([x1 - PAD_CAP_R[0] * 0.55, yAt(x1) - PAD_CAP_R[1] * 0.45, zS], PAD_CAP_R, [0, 0, -PAD_SLOPE * 2.5], { k: 0 });
    // 소매는 패드 끝에 매달려 팔과 평행하게
    const sx = Math.max(arm.J[0], x1 - sleeveR * 0.75);
    sleeveShift = [sx - arm.J[0], 0, 0];
    sleeveStart = { t: 0, r: Math.max(sleeveR, plan.armR + 1.2) };
    seam = [x1 + 0.6, yAt(x1) - 0.4, zS];
  } else {
    const seamT = Math.max(0, dropD); // 드롭 숄더면 솔기가 팔을 따라 dropD만큼 내려감
    sleeveStart = { t: seamT, r: Math.min(sleeveR * 1.04, plan.armR * 0.95 + 1.2) };
    const sp = pointAt(seamT);
    seam = dropD > 0 ? [sp[0] + plan.armR * 0.95, sp[1] + 0.5, sp[2]] : [gHalf, L.shoulder + 0.5 + Math.max(0, -dropD) * 0.35, zS];
  }
  // 소매 관: 솔기 → 겨드랑이 높이에서 소매통 → 소매 끝
  const tPit = Math.max(sleeveStart.t + 4, arm.upperLen * 0.28);
  const sleevePrims = [];
  const P = (t) => add(pointAt(t), sleeveShift);
  const rAt0 = (t) => {
    if (t <= tPit) return lerp(sleeveStart.r, Math.max(sleeveR * 1.04, sleeveStart.r), smooth(sleeveStart.t, tPit, t));
    return lerp(sleeveR * 1.04, cuffR, clamp((t - tPit) / Math.max(1, tEnd - tPit), 0, 1));
  };
  const rAt = (t) => Math.max(rAt0(t), armClear(t));
  // 굽은 팔을 따라가도록 4.5cm 남짓 간격 마디
  const knots = [sleeveStart.t, tPit];
  const tStop = tEnd + 2.5;
  const nMid = Math.max(1, Math.ceil((tStop - tPit) / 4.5));
  for (let k = 1; k <= nMid; k++) knots.push(tPit + ((tStop - tPit) * k) / nMid);
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1], b = knots[i];
    if (b <= a + 0.1) continue;
    sleevePrims.push(roundCone(P(a), P(b), rAt(a), rAt(Math.min(b, tEnd)), { k: 0 }));
  }
  const endP = P(tEnd), endDir = dirAt(tEnd);
  const sleeveCut = (x, y, z) => (x - endP[0]) * endDir[0] + (y - endP[1]) * endDir[1] + (z - endP[2]) * endDir[2];

  // ── 목둘레: 목 둘레 타원 기둥 + 앞이 깊게 파인 바닥선
  const nb = L.neckBase;
  const neckAx = plan.neckR + 1.5, neckAzB = plan.neckR + 1.6, neckAzF = plan.neckR + 4.2;
  const neckZc = plan.neckZc;
  const neckRegion = (x, y, z) => {
    const dz = z - neckZc;
    const az = dz >= 0 ? neckAzF : neckAzB;
    const e = Math.sqrt((x / neckAx) ** 2 + (dz / az) ** 2);
    const dEll = (e - 1) * Math.min(neckAx, az);
    const th = Math.atan2(x, dz);
    const c = (1 + Math.cos(th)) / 2;
    const yB = nb - 0.4 - 6.6 * c * c * c;
    return Math.min(Math.max(dEll, yB - y), nb + 2.5 - y);
  };

  const kJoin = 1.6;

  const bounds = (() => {
    let maxX = loftT.maxR + 2, minZ = -loftT.maxR - 4, maxZ = loftT.maxR + 4;
    let minY = Math.min(backHemY, hemY(hemZf)) - 3, maxY = nb + 4;
    for (const p of sleevePrims) { maxX = Math.max(maxX, p.max[0] + 2); minY = Math.min(minY, p.min[1] - 2); minZ = Math.min(minZ, p.min[2] - 2); maxZ = Math.max(maxZ, p.max[2] + 2); }
    if (pad) maxX = Math.max(maxX, pad.max[0] + 2, padCap.max[0] + 2);
    return { min: [-maxX, minY, minZ], max: [maxX, maxY, maxZ] };
  })();

  const torsoMinY = Math.min(backHemY, hemY(hemZf)) - 2;
  const sleeveMinY = Math.min(...sleevePrims.map((p) => p.min[1])) - 2;
  const sleeveMaxY = Math.max(...sleevePrims.map((p) => p.max[1])) + 2;
  const sleeveMinX = Math.min(...sleevePrims.map((p) => p.min[0])) - 2;

  return {
    plan,
    garment,
    structure,
    loftT,
    sleevePrims,
    pad,
    padCap,
    sleeveCut,
    neckRegion,
    hemY,
    kJoin,
    bounds,
    torsoMinY,
    sleeveRange: { minY: sleeveMinY, maxY: sleeveMaxY, minX: sleeveMinX },
    slices,
    status,
    sleeve: { tEnd, endP, endDir, pointAt: P, dirAt, tPit, short, sleeveR, start: sleeveStart.t, shift: sleeveShift },
    meta: {
      frontLift: round1(frontLift),
      backHemY: round1(backHemY),
      frontHemY: round1(backHemY + frontLift),
      chestOffset: round1(prof.delta),
      labels: buildLabels({ plan, status, seam, slices, P, tEnd, tPit, sleeveR, frontLift, backHemY, hemZf }),
    },
  };
}

const round1 = (n) => Math.round(n * 10) / 10;

function nearestSlice(slices, y) {
  const j = clamp(Math.round((slices[0].y - y) / SLICE), 0, slices.length - 1);
  return slices[j];
}

/** 핏 라벨 위치(cm, 3D). 어깨·소매는 오른쪽(+x), 가슴·총장은 왼쪽(−x) */
function buildLabels({ plan, status, seam, slices, P, tEnd, tPit, sleeveR, frontLift, backHemY }) {
  const out = [];
  const L = plan.L;
  const push = (part, position, side) => {
    const s = status[part];
    if (!s) return;
    out.push({ part, status: s.status, text: s.tag, position: position.map(round1), side });
  };
  push('shoulder', [seam[0], seam[1] + 0.3, seam[2] + 1], 1);
  const cs = nearestSlice(slices, L.chest);
  const i30 = Math.round((NA - 1) * (35 / 180));
  const th = (i30 / (NA - 1)) * Math.PI;
  push('chest', [-Math.sin(th) * cs.rg[i30], L.chest, cs.zc + Math.cos(th) * cs.rg[i30]], -1);
  // 총장: 옆구리 밑단(앞 기장 들림 라벨과 겹치지 않게)
  const hs = nearestSlice(slices, backHemY + 1);
  const iSide = Math.round((NA - 1) * (100 / 180));
  const th2 = (iSide / (NA - 1)) * Math.PI;
  push('length', [-Math.sin(th2) * hs.rg[iSide], backHemY + frontLift * 0.3 + 0.8, hs.zc + Math.cos(th2) * hs.rg[iSide]], -1);
  const pe = P(tEnd);
  // 소매길이: 소매 끝의 아래 가장자리. 반팔은 소매 끝이 겨드랑이(소매통 라벨) 바로 아래라 중심선에 두면 라벨이 겹침
  push('sleeveLength', [pe[0] + sleeveR * 0.8, pe[1] - sleeveR * 0.6, pe[2] + sleeveR * 0.3], 1);
  const pp = P(Math.min(tPit + 2, tEnd - 1));
  push('sleeveWidth', [pp[0] + sleeveR, pp[1], pp[2] + sleeveR * 0.2], 1);
  if (frontLift >= FRONT_LIFT_LABEL_MIN) {
    const fs = nearestSlice(slices, backHemY + frontLift);
    out.push({
      part: 'frontLift',
      status: 'lift',
      text: `앞 기장 들림 +${round1(frontLift)}cm`,
      position: [0, round1(backHemY + frontLift), round1(fs.zc + fs.rg[0] + 0.5)],
      side: 0,
    });
  }
  spreadCloseLabels(out);
  return out;
}

/** 같은 쪽 라벨 기준점이 세로로 이보다 가까우면(cm) 글자 상자를 위아래로 벌림 */
export const LABEL_MIN_GAP = 8; // 기본 화면에서 약 32px ≥ 라벨 높이(약 24px)

/**
 * 반팔은 소매 끝(소매길이)과 겨드랑이 아래(소매통) 기준점이 몇 cm밖에 안 떨어져 라벨이 겹침.
 * 기준점은 그대로 두고, 위쪽 라벨은 nudge −1(위로), 아래쪽은 +1(아래로) 표시해 화면에서 글자 상자만 벌림.
 */
export function spreadCloseLabels(labels) {
  for (const side of [1, -1]) {
    const list = labels.filter((l) => l.side === side).sort((a, b) => b.position[1] - a.position[1]);
    for (let i = 1; i < list.length; i++) {
      if (list[i - 1].position[1] - list[i].position[1] < LABEL_MIN_GAP) {
        list[i - 1].nudge = Math.max(-1, (list[i - 1].nudge ?? 0) - 1);
        list[i].nudge = Math.min(1, (list[i].nudge ?? 0) + 1);
      }
    }
  }
  return labels;
}

// ───────── SDF 장면(surfaceNets용) ─────────

export function garmentScene(gp) {
  const { loftT, sleevePrims, pad, padCap, sleeveCut, neckRegion, hemY, kJoin, torsoMinY, sleeveRange } = gp;
  return {
    bounds: gp.bounds,
    prepare(cx, cy, cz, hd, band) {
      const ax = Math.abs(cx);
      const nearTorso = cy + hd >= torsoMinY - 2;
      const nearSleeve = cy + hd >= sleeveRange.minY && cy - hd <= sleeveRange.maxY && ax + hd >= sleeveRange.minX;
      if (!nearTorso && !nearSleeve) return null;
      return { torso: nearTorso, sleeve: nearSleeve };
    },
    evalParts(ctx, x, y, z) {
      const ax = x < 0 ? -x : x;
      let tS = 1e3, tC = -1e3, sS = 1e3, sC = -1e3;
      if (ctx.torso) {
        tS = loftT.fn(ax, y, z);
        if (pad) tS = smin(smin(tS, evalPrim(pad, ax, y, z), 0.8), evalPrim(padCap, ax, y, z), 1.2);
        tC = Math.max(hemY(z) - y, -neckRegion(ax, y, z));
      }
      if (ctx.sleeve) {
        for (const p of sleevePrims) sS = smin(sS, evalPrim(p, ax, y, z), 0.6);
        sC = sleeveCut(ax, y, z);
      }
      const dT = Math.max(tS, tC), dS = Math.max(sS, sC);
      if (dT <= dS) return { surf: smin(tS, dS, kJoin), cut: tC };
      return { surf: smin(sS, dT, kJoin), cut: sC };
    },
  };
}

// ───────── 주름(노멀 변형 + 얕은 실제 변위) ─────────

const PATTERN_GAIN = 1.0;

/**
 * 끼임/여유 정도(fit severity)에 비례한 주름. 높이장 h(p)를 만들고
 * 법선을 그 기울기만큼 기울이고(노멀 변형), 표면을 h의 일부만큼 실제로 밀어 실루엣에도 조금 보이게.
 * 또 골짜기를 어둡게 하는 shade(0.75~1) 꼭짓점 값을 만듦.
 */
export function applyWrinkles(mesh, gp) {
  const { positions: P, normals: N } = mesh;
  const nv = P.length / 3;
  const shade = new Float32Array(nv).fill(1);
  const sev = (part, st) => (gp.status[part]?.status === st ? gp.status[part].severity : 0);
  const chestLoose = sev('chest', FIT.LOOSE), chestTight = sev('chest', FIT.TIGHT);
  const lengthLong = sev('length', FIT.LOOSE);
  const shoulderLoose = sev('shoulder', FIT.LOOSE), shoulderTight = sev('shoulder', FIT.TIGHT);
  const sleeveLoose = sev('sleeveWidth', FIT.LOOSE), sleeveTight = sev('sleeveWidth', FIT.TIGHT);
  const sleeveLong = sev('sleeveLength', FIT.LOOSE);
  const { L } = gp.plan;
  const sl = gp.sleeve;
  const soft = gp.structure === 'soft';
  const slices = gp.slices;
  const backHemY = gp.meta.backHemY;
  const NAm = NA - 1;

  // 몸판에서 옷과 몸 사이 공간(cm): 천이 떠 있을수록 늘어진 주름이 생김
  const gapAt = (ax, y, z) => {
    const s = nearestSlice(slices, y);
    const th = Math.atan2(ax, z - s.zc);
    const i = clamp(Math.round((th / Math.PI) * NAm), 0, NAm);
    return s.rg[i] - s.rb[i] - FABRIC;
  };
  /** 소매 축 기준 좌표: t(어깨 관절에서 팔 중심선을 따라 잰 거리), φ(축 둘레 각), 축까지 거리 */
  const shift = sl.shift ?? [0, 0, 0];
  const sleeveCoord = (x, y, z) => gp.plan.arm.project([x - shift[0], y - shift[1], z - shift[2]]);
  /** 이 점이 소매 쪽 표면인지(몸판 표면보다 소매 관에 더 가까움) */
  const onSleeve = (ax, y, z) => {
    let dS = 1e3;
    for (const p of gp.sleevePrims) dS = Math.min(dS, evalPrim(p, ax, y, z));
    return Math.abs(dS) < Math.abs(gp.loftT.fn(ax, y, z)) + 0.3;
  };

  const field = (x, y, z, inSleeve) => {
    const ax = Math.abs(x);
    let h = 0;
    if (inSleeve) {
      const sc = sleeveCoord(ax, y, z);
      const u = clamp((sc.t - sl.start) / Math.max(1, sl.tEnd - sl.start), 0, 1);
      // 소매통 여유: 소매를 따라 세로로 늘어지는 주름(소매 끝으로 갈수록 깊게, 축 둘레로 불규칙하게)
      if (sleeveLoose) h += 0.5 * sleeveLoose * (0.3 + 0.7 * u) * Math.sin(sc.phi * 3 + 1.4 * Math.sin(sc.phi * 2 + sc.t * 0.25) + 0.6);
      // 소매통 끼임: 위팔 둘레를 감는 당김 주름
      if (sleeveTight) h += 0.2 * sleeveTight * Math.exp(-(((sc.t - sl.tPit) / 6) ** 2)) * Math.sin(sc.t * 2.0 + sc.phi * 0.8);
      // soft 드롭 숄더: 솔기 아래로 처지는 사선 주름
      if (shoulderLoose && soft) h += 0.42 * shoulderLoose * Math.exp(-(((sc.t - sl.start - 4) / 5) ** 2)) * Math.sin(sc.phi * 1.6 + sc.t * 0.45);
      // 긴소매가 길면 손목 위로 쌓이는 주름(반팔은 해당 없음)
      if (sleeveLong && !sl.short) h += 0.3 * sleeveLong * smooth(sl.tEnd - 9, sl.tEnd, sc.t) * Math.sin(sc.t * 1.6 + 0.8 * Math.sin(sc.phi * 3));
      return h * PATTERN_GAIN;
    }
    const s = nearestSlice(slices, y);
    const th = Math.atan2(ax, z - s.zc);
    // 늘어진 세로 주름: 떠 있는 정도와 가슴 여유에 비례, 아래로 갈수록 깊게
    const gap = gapAt(ax, y, z);
    const hang = smooth(0.4, 3.5, gap) * (0.25 + chestLoose) * smooth(L.chest + 2, L.chest - 10, y);
    if (hang > 0) h += 0.55 * Math.min(1.2, hang) * Math.sin(th * 11 + 1.3 * Math.sin(y * 0.13 + th * 2.5));
    // 끼임: 가슴·등을 가로지르는 당김 주름
    if (chestTight) h += 0.24 * chestTight * Math.exp(-(((y - L.chest) / 7) ** 2)) * Math.sin(y * 1.7 + th * 1.6) * (0.4 + 0.6 * Math.sin(th));
    if (shoulderTight) h += 0.2 * shoulderTight * Math.exp(-(((y - L.shoulder + 3) / 4) ** 2)) * Math.sin(ax * 1.4 - y * 1.1);
    // 총장이 길면 밑단 위로 가로로 쌓이는 주름
    if (lengthLong) h += 0.3 * lengthLong * smooth(backHemY + 9, backHemY, y) * Math.sin(y * 1.5 + 0.7 * Math.sin(th * 5));
    return h * PATTERN_GAIN;
  };

  const e = 0.35;
  for (let v = 0; v < nv; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    const inS = onSleeve(Math.abs(x), y, z);
    const h = field(x, y, z, inS);
    if (h === 0) continue;
    const gx = (field(x + e, y, z, inS) - h) / e;
    const gy = (field(x, y + e, z, inS) - h) / e;
    const gz = (field(x, y, z + e, inS) - h) / e;
    let nx = N[v * 3], ny = N[v * 3 + 1], nz = N[v * 3 + 2];
    const gn = gx * nx + gy * ny + gz * nz;
    const tx = gx - gn * nx, ty = gy - gn * ny, tz = gz - gn * nz;
    nx -= tx * 1.4; ny -= ty * 1.4; nz -= tz * 1.4;
    const len = Math.hypot(nx, ny, nz) || 1;
    // 실제 변위는 바깥(h>0)으로만 조금: 몸을 파고들지 않게
    const disp = Math.max(0, h) * 0.6;
    P[v * 3] += N[v * 3] * disp; P[v * 3 + 1] += N[v * 3 + 1] * disp; P[v * 3 + 2] += N[v * 3 + 2] * disp;
    N[v * 3] = nx / len; N[v * 3 + 1] = ny / len; N[v * 3 + 2] = nz / len;
    shade[v] = clamp(1 + h * 0.35, 0.72, 1.06);
  }
  mesh.shade = shade;
  return mesh;
}
