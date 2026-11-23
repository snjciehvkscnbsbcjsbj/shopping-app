// 하의·신발 3D 쉘. 상의(garmentPlan.js)와 같은 방식: 맞춘 마네킹을 재서 → 부위별 여유만큼 부풀린 SDF → Surface Nets.
//  - 하의: 허리·엉덩이 판(몸통 단면 극좌표 loft, 가랑이 위) + 다리 관(다리 중심선을 따라가는 round cone 사슬).
//          다리 관 반지름 = max(몸 + 천 두께, 옷 반지름). 옷 반지름은 허벅지 → 밑단으로 이어져
//          슬림(밑단 좁음)·레귤러·와이드(밑단 넓음) 차이가 보임. 밑단 높이 = 가랑이 − 옷 안쪽 길이 × (마네킹 인심 / 내 인심).
//  - 신발: 발 정점을 앞뒤로 나눠 잰 단면(폭·높이)을 따라 타원 관 + 밑창. 사이즈가 발보다 크면 앞코가 길어짐.
// 그림용이며 핏 판정은 fitPredict.js가 함. 좌우 대칭이라 오른쪽(x > 0)만 만들고 거울 복사(surfaceNets).
import { makeSlicer, convexHull, hullBounds, hullPerimeter, rayHull } from './meshSection.js';
import { roundCone, roundBox, evalPrim, smin } from './sdf.js';
import { NA, thetaOf, polarPerimeter } from './measure.js';
import { FABRIC, easeWeight, makePolarLoft, spreadCloseLabels } from './garmentPlan.js';
import { BODY_RISE_RATIO, shoeKind } from '../fitPredict.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const round1 = (n) => Math.round(n * 10) / 10;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** 밑위(앞 솔기 길이, 곡선) 중 가랑이 → 허리밴드 세로 높이 비율 */
export const RISE_VERTICAL = 0.68;
/** 엉덩이 가장 넓은 곳: 가랑이 ~ 허리밴드 사이 이 비율 높이 */
const HIP_AT = 0.45;
const SLICE = 1.0;
const LEG_STEP = 2;

/**
 * 맞춘 마네킹의 하체 설계도: 오른쪽 다리 단면(중심·바깥까지 반지름), 발 정점 단면.
 * @param model prepareModel 결과
 * @param fit   fitMannequin 결과
 */
export function buildLowerPlan(model, fit) {
  const P = fit.positions;
  const L = fit.L;
  const slicer = makeSlicer(P, model.torsoTris);
  const floor = L.bottom;
  const ankleY = floor + 0.068 * L.H;
  const legCache = new Map();
  /** 오른쪽 다리 단면: 중심(cx, cz), 중심에서 가장 먼 점까지(덮는 반지름), 둘레 */
  const legAt = (y) => {
    const key = Math.round(y * 4);
    if (!legCache.has(key)) {
      const hull = convexHull(slicer(y, (x) => x > 0.2));
      if (!hull.length) legCache.set(key, null);
      else {
        const b = hullBounds(hull);
        const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
        let rMax = 0;
        for (const [x, z] of hull) rMax = Math.max(rMax, Math.hypot(x - cx, z - cz));
        legCache.set(key, { cx, cz, r: rMax, perimeter: hullPerimeter(hull) });
      }
    }
    return legCache.get(key);
  };
  // 발: 발목 아래 정점을 앞뒤(z) 칸으로 나눠 폭·높이를 잼
  const foot = { minZ: Infinity, maxZ: -Infinity, minX: Infinity, maxX: -Infinity, top: -Infinity };
  const fv = [];
  for (let i = 0; i < P.length; i += 3) {
    if (P[i] > 0.5 && P[i + 1] < ankleY) {
      fv.push(P[i], P[i + 1], P[i + 2]);
      foot.minZ = Math.min(foot.minZ, P[i + 2]); foot.maxZ = Math.max(foot.maxZ, P[i + 2]);
      foot.minX = Math.min(foot.minX, P[i]); foot.maxX = Math.max(foot.maxX, P[i]);
      foot.top = Math.max(foot.top, P[i + 1]);
    }
  }
  const NB = 14;
  const bins = Array.from({ length: NB }, () => ({ minX: Infinity, maxX: -Infinity, top: -Infinity, n: 0 }));
  for (let i = 0; i < fv.length; i += 3) {
    const b = clamp(Math.floor(((fv[i + 2] - foot.minZ) / (foot.maxZ - foot.minZ || 1)) * NB), 0, NB - 1);
    const bin = bins[b];
    bin.minX = Math.min(bin.minX, fv[i]); bin.maxX = Math.max(bin.maxX, fv[i]); bin.top = Math.max(bin.top, fv[i + 1]); bin.n++;
  }
  // 빈 칸은 이웃으로 채움
  for (let b = 0; b < NB; b++) if (!bins[b].n) Object.assign(bins[b], bins[b - 1] ?? bins.find((x) => x.n));
  foot.bins = bins;
  foot.length = foot.maxZ - foot.minZ;
  return { L, floor, ankleY, legAt, foot, inseam: L.crotch - floor };
}

// ───────── 하의 ─────────

/**
 * 허리·엉덩이 판의 극좌표 단면(상의와 같은 중심·각도). 상의를 같이 입을 때 '밑에 깔린 천'(underlay)으로도 씀.
 * @returns { slices, bandY, hipY, at(y) → Float32Array | null }
 */
export function buildPelvisProfile(plan, lower, body, garment) {
  const { L } = plan;
  const s = lower.inseam / (body.inseam || lower.inseam);
  const rise = isNum(garment.rise) ? garment.rise : (body.inseam || 78) * BODY_RISE_RATIO;
  const bandY = Math.min(L.crotch + rise * RISE_VERTICAL * s, L.waistGirth + 2);
  const hipY = L.crotch + (bandY - L.crotch) * HIP_AT;
  const waistEase = isNum(garment.waistHalf) ? Math.max(0, garment.waistHalf * 2 - body.waistCirc) : 4;
  const hipEase = isNum(garment.hipHalf) && isNum(body.hipCirc) ? Math.max(0, garment.hipHalf * 2 - body.hipCirc) : 6;
  const slices = [];
  for (let y = bandY + 0.5; y >= L.crotch - 1.5; y -= SLICE) slices.push({ y });
  for (const sl of slices) {
    const yc = clamp(sl.y, L.crotch, L.neckBase);
    sl.zc = (plan.frontAt(yc) + plan.backAt(yc)) / 2;
    const sec = plan.torsoAt(Math.max(sl.y, L.crotch + 0.5));
    sl.rb = new Float32Array(NA);
    for (let i = 0; i < NA; i++) {
      const th = thetaOf(i);
      sl.rb[i] = sec ? rayHull(sec.hull, 0, sl.zc, Math.sin(th), Math.cos(th), 'exit') : 0;
    }
    // 높이별 여유: 허리밴드(허리 여유) → 엉덩이(엉덩이 여유) → 가랑이
    const ease = sl.y >= hipY ? lerp(hipEase, waistEase, clamp((sl.y - hipY) / Math.max(1, bandY - hipY), 0, 1)) : hipEase;
    const base = Float32Array.from(sl.rb, (r) => r + FABRIC);
    const target = polarPerimeter(base) + ease;
    const withDelta = (d) => Float32Array.from(sl.rb, (r, i) => r + FABRIC + d * easeWeight(thetaOf(i)));
    let lo = 0, hi = 30;
    for (let it = 0; it < 24; it++) {
      const mid = (lo + hi) / 2;
      if (polarPerimeter(withDelta(mid)) < target) lo = mid; else hi = mid;
    }
    sl.rg = withDelta(lo);
  }
  const at = (y) => {
    if (y > slices[0].y || y < slices[slices.length - 1].y) return null;
    const j = clamp(Math.round((slices[0].y - y) / SLICE), 0, slices.length - 1);
    return slices[j].rg;
  };
  return { slices, bandY, hipY, at, waistEase, hipEase };
}

/**
 * @param plan    buildMeshPlan 결과(몸통 단면)
 * @param lower   buildLowerPlan 결과(다리·발)
 * @param body    치수(waistCirc, hipCirc, thighCirc, inseam)
 * @param garment 하의 사이즈 실측 { waistHalf, hipHalf, thighHalf, rise, hemHalf, totalLength }
 * @param opts    { fit: predictBottomFit 결과, lengthKind }
 */
export function buildBottomPlan(plan, lower, body, garment, opts = {}) {
  const { L } = plan;
  const status = Object.fromEntries((opts.fit?.parts ?? []).map((p) => [p.part, p]));
  const pelvis = buildPelvisProfile(plan, lower, body, garment);
  const loft = makePolarLoft(pelvis.slices);
  const s = lower.inseam / (body.inseam || lower.inseam);

  // 밑단 높이: 가랑이 − 옷 안쪽 길이(총장 − 밑위) × 비율. 바닥보다 길면 바닥에 쌓임(밑단이 약간 넓어짐)
  const rise = isNum(garment.rise) ? garment.rise : (body.inseam || 78) * BODY_RISE_RATIO;
  const gInseam = garment.totalLength - rise;
  const rawHemY = L.crotch - gInseam * s;
  const minHem = lower.floor + 1.2;
  const pooled = Math.max(0, minHem - rawHemY);
  const hemY = Math.max(minHem, rawHemY);

  // 다리 관 반지름: 허벅지(가랑이 아래) → 밑단
  const thighY = L.crotch - 4;
  const legT = lower.legAt(thighY) ?? lower.legAt(L.crotch - 8);
  const thighEase = isNum(garment.thighHalf) && isNum(body.thighCirc) ? Math.max(0, garment.thighHalf * 2 - body.thighCirc) : 8;
  const rThighG = legT.perimeter / (2 * Math.PI) + FABRIC + thighEase / (2 * Math.PI) + 0.4;
  const hemLeg = lower.legAt(Math.max(hemY, lower.ankleY + 1)) ?? legT;
  const rHemG = (isNum(garment.hemHalf) ? (garment.hemHalf * 2) / (2 * Math.PI) : rThighG * 0.62) + pooled * 0.25;
  const gR = (y) => lerp(rThighG, rHemG, clamp((thighY - y) / Math.max(1, thighY - hemY), 0, 1));

  // 다리 중심선 마디(가랑이 위 3cm에서 밑단 아래 2cm까지)
  const knots = [];
  const yTop = L.crotch + 3;
  const yBot = hemY - 2;
  for (let y = yTop; y > yBot; y -= LEG_STEP) knots.push(y);
  knots.push(yBot);
  const pts = knots.map((y) => {
    const leg = lower.legAt(clamp(y, Math.max(lower.ankleY + 1, hemY - 1), L.crotch - 1.5)) ?? hemLeg;
    const bodyR = y > L.crotch - 1.5 ? leg.r : leg.r;
    return { y, c: [leg.cx, y, leg.cz], r: Math.max(bodyR + FABRIC + 0.2, gR(y)), rMin: bodyR + FABRIC + 0.2 };
  });
  // 가랑이 근처: 다리 관 바깥이 골반 판 옆선보다 튀어나오면 엉덩이 아래 턱이 생김(허벅지가 두꺼울수록 큼)
  //  (골반 판이 더 넓으면 반대로 턱이 짐) → 위쪽 끝은 골반 판 옆선에 맞추고, 허벅지 아래(thighY − 6)로 가며 원래 반지름으로.
  //  몸(다리 + 천)보다 작아지지는 않음
  //  가랑이 위(골반 판 안)는 그 높이의 골반 옆선보다 0.2cm 안쪽에 숨김
  const iSideP = Math.round((NA - 1) * 0.5);
  const sideAt = (y) => pelvis.slices.reduce((a, sl) => (Math.abs(sl.y - y) < Math.abs(a.y - y) ? sl : a)).rg[iSideP];
  const lowY = pelvis.slices[pelvis.slices.length - 1].y;
  const capFrom = thighY - 6;
  for (const p of pts) {
    if (p.y <= capFrom) continue;
    const inside = p.y > lowY + 0.5;
    const cap = inside ? sideAt(p.y) - 0.2 - p.c[0] : Math.max(p.rMin, sideAt(lowY) + 0.1 - p.c[0]);
    const w = clamp((p.y - capFrom) / Math.max(1, lowY - capFrom), 0, 1);
    p.r = inside ? Math.max(0.5, cap) : Math.max(p.rMin, lerp(p.r, cap, w));
  }
  // 넓은 통(와이드)은 위에서 수직으로 떨어지게: 중심을 위쪽 중심과 섞음
  const wide = rHemG > (hemLeg.r + FABRIC) * 1.45;
  if (wide) {
    const top = pts[0].c;
    for (const p of pts) {
      const t = clamp((L.crotch - p.y) / Math.max(1, L.crotch - hemY), 0, 1);
      p.c = [lerp(p.c[0], lerp(top[0], p.c[0], 0.55), t), p.y, lerp(p.c[2], top[2], 0.35 * t)];
    }
  }
  const legPrims = [];
  for (let i = 1; i < pts.length; i++) legPrims.push(roundCone(pts[i - 1].c, pts[i].c, pts[i - 1].r, pts[i].r, { k: 0 }));
  const legMaxX = Math.max(...legPrims.map((p) => p.max[0]));

  const bounds = {
    min: [-Math.max(loft.maxR, legMaxX) - 2, hemY - 3, Math.min(-loft.maxR, ...legPrims.map((p) => p.min[2])) - 3],
    max: [Math.max(loft.maxR, legMaxX) + 2, pelvis.bandY + 3, Math.max(loft.maxR, ...legPrims.map((p) => p.max[2])) + 3],
  };

  const labels = [];
  const push = (part, position, side) => {
    const st = status[part];
    if (!st) return;
    labels.push({ part: `bottom.${part}`, status: st.status, text: st.tag, position: position.map(round1), side });
  };
  const band = pelvis.slices[1] ?? pelvis.slices[0];
  const iSide = Math.round((NA - 1) * 0.5);
  push('waist', [band.rg[iSide], pelvis.bandY - 1, band.zc], 1);
  const hipSl = pelvis.slices.reduce((a, sl) => (Math.abs(sl.y - pelvis.hipY) < Math.abs(a.y - pelvis.hipY) ? sl : a));
  push('hip', [-hipSl.rg[iSide], pelvis.hipY, hipSl.zc], -1);
  const th = pts.find((p) => p.y <= L.crotch - 7) ?? pts[1];
  push('thigh', [th.c[0] + th.r, th.y, th.c[2]], 1);
  const last = pts[pts.length - 2] ?? pts[pts.length - 1];
  push('length', [-(last.c[0] + last.r), hemY + 1, last.c[2]], -1);
  spreadCloseLabels(labels);

  return {
    kind: 'bottom',
    plan,
    loft,
    legPrims,
    hemY,
    bandY: pelvis.bandY,
    crotchY: L.crotch,
    bounds,
    pelvis,
    status,
    meta: {
      hemY: round1(hemY),
      bandY: round1(pelvis.bandY),
      hemRadius: round1(rHemG),
      thighRadius: round1(rThighG),
      pooled: round1(pooled),
      wide,
      labels,
    },
  };
}

export function bottomScene(bp) {
  const { loft, legPrims, hemY, bandY, crotchY } = bp;
  return {
    bounds: bp.bounds,
    prepare(cx, cy, cz, hd) {
      const pelvis = cy + hd >= crotchY - 3 && cy - hd <= bandY + 1;
      const legs = cy - hd <= crotchY + 4 && cy + hd >= hemY - 3;
      if (!pelvis && !legs) return null;
      return { pelvis, legs };
    },
    evalParts(ctx, x, y, z) {
      const ax = x < 0 ? -x : x;
      let dP = 1e3, dL = 1e3;
      if (ctx.pelvis) dP = loft.fn(ax, y, z);
      if (ctx.legs) for (const p of legPrims) dL = smin(dL, evalPrim(p, ax, y, z), 0.6);
      return { surf: smin(dP, dL, 1.6), cut: Math.max(y - bandY, hemY - y) };
    },
  };
}

// ───────── 신발 ─────────
// 발 정점을 앞뒤(z) 칸으로 잰 단면(가운데 x, 반폭, 발등 높이)을 따라
//  - 밑창: 발 윤곽을 따라가는 둥근 판(두께는 종류별, 앞코는 살짝 들림)
//  - 갑피: 속이 빈 껍데기(두께 SHELL). 앞코는 둥글게 낮아지고, 발등을 덮고, 목(칼라)은 뒤꿈치 쪽이 높게 비스듬히 잘림
//  - 샌들: 밑창 + 발가락·발등·발목 끈 3개
// 사이즈가 발보다 크면 앞코가 그만큼 길어짐(핏 판정과 같은 방향)

/** 종류별 모양 값(키 대비 높이는 ×H) */
export const SHOE_STYLE = {
  sneakers: { sole: 2.6, collarBack: 0.06, collarFront: 0.046, toeH: 4.6, toeTaper: 0.5, heelLift: 0, roundness: 0.9 },
  formal: { sole: 1.5, collarBack: 0.046, collarFront: 0.034, toeH: 3.6, toeTaper: 0.72, heelLift: 1.6, roundness: 0.75 },
  sandal: { sole: 2.0, collarBack: 0.04, collarFront: 0.03, toeH: 3.0, toeTaper: 0.45, heelLift: 0, roundness: 0.9 },
};
const SHELL = 0.5;

/** 둥근 사각형(2D) 거리: 가운데에서 반폭 a, 반높이 b, 모서리 반지름 r */
const roundRect = (dx, dy, a, b, r) => {
  const qx = Math.abs(dx) - a + r, qy = Math.abs(dy) - b + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};

/**
 * @param lower  buildLowerPlan 결과
 * @param body   치수(footLength mm)
 * @param shoe   { mm, articleType }
 * @param opts   { fit: 사이즈 판정 { status, statusLabel } }
 */
export function buildShoePlan(lower, body, shoe, opts = {}) {
  const { foot, floor, L } = lower;
  const kind = shoeKind(shoe.articleType);
  const st = SHOE_STYLE[kind];
  const footMm = body.footLength || foot.length * 10;
  const s = foot.length / (footMm / 10); // 마네킹 발 cm / 내 발 cm
  const room = ((shoe.mm - footMm) / 10) * s; // 발보다 남는 길이(마네킹 기준 cm)
  const heelZ = foot.minZ - 0.9;
  const toeZ = foot.maxZ + Math.max(0.8, room * 0.8 + 0.6) + (kind === 'formal' ? 1.6 : 0);
  const len = toeZ - heelZ;
  // 발 단면 칸을 앞뒤로 두 번 고르게(칸 사이 계단이 갑피에 줄무늬로 남지 않게)
  let bins = foot.bins.map((b) => ({ cx: (b.minX + b.maxX) / 2, hw: (b.maxX - b.minX) / 2, top: b.top }));
  for (let pass = 0; pass < 2; pass++) {
    bins = bins.map((b, i) => {
      const a = bins[Math.max(0, i - 1)], c = bins[Math.min(bins.length - 1, i + 1)];
      return { cx: (a.cx + 2 * b.cx + c.cx) / 4, hw: (a.hw + 2 * b.hw + c.hw) / 4, top: (a.top + 2 * b.top + c.top) / 4 };
    });
  }
  const NB = bins.length;
  const ease = 0.6;
  const soleTop = floor + 0.4; // 발바닥 바로 아래
  const soleBot = soleTop - st.sole;

  /** 앞뒤 위치 u(0 뒤꿈치 ~ 1 앞코)에서의 단면 */
  const sectionAt = (z) => {
    const uf = (z - foot.minZ) / (foot.maxZ - foot.minZ || 1);
    const f = clamp(uf * NB - 0.5, 0, NB - 1);
    const i = Math.floor(f), t = f - i;
    const a = bins[i], b = bins[Math.min(NB - 1, i + 1)];
    const cx = lerp(a.cx, b.cx, t);
    let hw = lerp(a.hw, b.hw, t) + ease;
    let top = lerp(a.top, b.top, t) + ease;
    const u = (z - heelZ) / len;
    // 앞코: 끝 22% 구간에서 폭·높이를 둥글게 줄임(구두는 더 뾰족하게)
    const k = clamp((u - 0.78) / 0.22, 0, 1);
    hw *= 1 - st.toeTaper * k * k;
    top = Math.min(top, soleTop + st.toeH + (1 - k) * 6);
    top = lerp(top, soleTop + st.toeH * 0.55, k * k);
    // 뒤꿈치: 둥글게
    const kh = clamp((0.07 - u) / 0.07, 0, 1);
    hw *= 1 - 0.25 * kh * kh;
    return { cx, hw: Math.max(1.2, hw), top: Math.max(soleTop + 2.2, top), u };
  };

  // 목(칼라) 높이: 발목 둘레 입구만 자름. 뒤꿈치 높게 → 앞(발등 입구, throat) 낮게.
  // 입구 앞(발가락 쪽)은 갑피가 발등을 덮고 닫혀 있음
  const THROAT = 0.45;
  const collarAt = (z) => {
    const u = (z - heelZ) / len;
    if (u > THROAT) return Infinity;
    return floor + L.H * lerp(st.collarBack, st.collarFront, smoothU(clamp(u, 0, THROAT) / THROAT));
  };
  const heelLift = (z) => st.heelLift * clamp(1 - (z - heelZ) / (len * 0.3), 0, 1);

  /** 갑피 바깥면 거리(꽉 찬 덩어리) */
  const upperSolid = (x, y, z) => {
    const sec = sectionAt(clamp(z, heelZ, toeZ));
    const yc = (soleTop + sec.top) / 2;
    const b = (sec.top - soleTop) / 2 + 0.3;
    // 둥근 사각형 단면: 바닥 모서리는 각지고(밑창에 붙음) 위는 둥글게
    let d = roundRect(x - sec.cx, y - yc, sec.hw, b, Math.min(sec.hw, b) * st.roundness);
    const dz = Math.max(heelZ - z, z - toeZ);
    if (dz > 0) d = Math.max(d, dz);
    return d;
  };
  /** 밑창: 발 윤곽 따라 둥근 판(앞코 쪽으로 살짝 들림) */
  const sole = (x, y, z) => {
    const sec = sectionAt(clamp(z, heelZ - 0.4, toeZ + 0.4));
    const u = (z - heelZ) / len;
    const spring = clamp((u - 0.85) / 0.15, 0, 1) ** 2 * 1.2;
    const lift = heelLift(z);
    const c = (soleTop + soleBot) / 2 + spring + lift / 2;
    let d = roundRect(x - sec.cx, y - c, sec.hw + 0.35, st.sole / 2 + lift / 2, 0.6);
    const dz = Math.max(heelZ - 0.4 - z, z - toeZ - 0.4);
    if (dz > 0) d = Math.max(d, dz);
    return d;
  };
  // 샌들 끈 위치(앞뒤 비율)
  const straps = [0.72, 0.48, 0.16];

  const fn = (x, y, z) => {
    const outer = upperSolid(x, y, z);
    // 갑피는 꽉 찬 덩어리(얇은 껍데기는 격자보다 얇아 줄무늬가 생김). 발·다리가 안에 있어 속은 보이지 않음
    // 샌들 끈만 얇은 껍데기로
    let up = Math.max(kind === 'sandal' ? Math.max(outer, -(outer + SHELL)) : outer, y - collarAt(z)); // 목(발목 입구)에서 자름
    if (kind === 'sandal') {
      const u = (z - heelZ) / len;
      let band = Infinity;
      for (const sU of straps) band = Math.min(band, Math.abs(u - sU) * len - 1.1);
      up = Math.max(up, band);
    }
    return Math.min(up, sole(x, y, z));
  };

  const labels = [];
  const fit = opts.fit;
  if (fit) {
    const front = sectionAt(foot.maxZ - 3);
    labels.push({
      part: 'shoes.length',
      status: fit.status,
      text: `신발 ${fit.statusLabel} · ${shoe.mm}`,
      position: [round1(front.cx + front.hw), round1(soleTop + 3), round1(foot.maxZ - 3)],
      side: 1,
    });
  }
  const widest = Math.max(...bins.map((b) => b.hw)) + ease + 1;
  const maxX = Math.max(foot.maxX, (foot.minX + foot.maxX) / 2 + widest) + 2;
  return {
    kind: 'shoes',
    fn,
    shoeKind: kind,
    collarMax: floor + L.H * st.collarBack,
    bounds: { min: [-maxX, soleBot - 2, heelZ - 2], max: [maxX, floor + L.H * st.collarBack + 3, toeZ + 2] },
    meta: { toeExtra: round1(toeZ - foot.maxZ), collarY: round1(floor + L.H * st.collarBack), collarFrontY: round1(floor + L.H * st.collarFront), sole: st.sole, kind, labels },
    // 테스트·그림 확인용
    collarY: floor + L.H * st.collarBack,
    soleBottom: soleBot,
  };
}

const smoothU = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

export function shoeScene(sp) {
  return {
    bounds: sp.bounds,
    prepare(cx, cy, cz, hd) {
      if (cy - hd > sp.collarMax + 2) return null;
      return {};
    },
    evalParts(_ctx, x, y, z) {
      const ax = x < 0 ? -x : x;
      return { surf: sp.fn(ax, y, z), cut: -Infinity };
    },
  };
}
