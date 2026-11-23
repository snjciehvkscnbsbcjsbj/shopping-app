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
    return { y, c: [leg.cx, y, leg.cz], r: Math.max(bodyR + FABRIC + 0.2, gR(y)) };
  });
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

/** 신발 종류별 목 높이(바닥에서, 키 대비) */
const COLLAR = { sneakers: 0.052, formal: 0.04, sandal: 0.022 };

/**
 * @param lower  buildLowerPlan 결과
 * @param body   치수(footLength mm)
 * @param shoe   { mm, articleType }
 * @param opts   { fit: predictShoeFit의 사이즈 결과 }
 */
export function buildShoePlan(lower, body, shoe, opts = {}) {
  const { foot, floor, L } = lower;
  const kind = shoeKind(shoe.articleType);
  const footMm = body.footLength || foot.length * 10;
  const s = foot.length / (footMm / 10); // 마네킹 발 cm / 내 발 cm
  const room = ((shoe.mm - footMm) / 10) * s; // 발보다 남는 길이(마네킹 기준 cm)
  const heelZ = foot.minZ - 0.7;
  const toeZ = foot.maxZ + Math.max(0.5, room * 0.8 + 0.3);
  const collarY = floor + COLLAR[kind] * L.H;
  const bins = foot.bins;
  const NB = bins.length;
  const sole = 1.1;
  const ease = 0.55;
  const widest = Math.max(...bins.map((b) => (b.maxX - b.minX) / 2));
  const cxMid = (foot.minX + foot.maxX) / 2;

  /** z에서의 단면(가운데 x, 반폭, 윗면 높이). 발보다 앞(앞코)은 끝칸을 둥글게 줄임 */
  const sectionAt = (z) => {
    const u = (z - foot.minZ) / (foot.maxZ - foot.minZ || 1);
    const f = clamp(u * NB - 0.5, 0, NB - 1);
    const i = Math.floor(f), t = f - i;
    const a = bins[i], b = bins[Math.min(NB - 1, i + 1)];
    let cx = lerp((a.minX + a.maxX) / 2, (b.minX + b.maxX) / 2, t);
    let hw = lerp((a.maxX - a.minX) / 2, (b.maxX - b.minX) / 2, t) + ease;
    let top = lerp(a.top, b.top, t) + ease;
    if (z > foot.maxZ) {
      const k = clamp((z - foot.maxZ) / Math.max(0.5, toeZ - foot.maxZ), 0, 1);
      hw *= 1 - 0.55 * k * k;
      top = lerp(top, floor + 2.2, k);
    }
    if (z < foot.minZ) hw *= 0.92;
    return { cx, hw: Math.max(1.2, hw), top: Math.min(top, collarY + 2) };
  };
  const solePrim = roundBox([cxMid, floor - sole * 0.35, (heelZ + toeZ) / 2], [widest + ease + 0.2, sole * 0.55, (toeZ - heelZ) / 2], 0.6, [0, 0, 0], { k: 0 });

  const fn = (x, y, z) => {
    const sec = sectionAt(clamp(z, heelZ, toeZ));
    const cy = (floor + sec.top) / 2;
    const a = sec.hw, b = (sec.top - floor) / 2 + 0.4;
    const e = Math.hypot((x - sec.cx) / a, (y - cy) / b);
    let d = (e - 1) * Math.min(a, b);
    const dz = Math.max(heelZ - z, z - toeZ);
    if (dz > 0) d = Math.max(d, dz) + (d > 0 ? 0 : 0);
    return d;
  };

  const labels = [];
  const st = opts.fit;
  if (st) {
    labels.push({
      part: 'shoes.length',
      status: st.status,
      text: `신발 ${st.statusLabel} · ${shoe.mm}`,
      position: [round1(cxMid + widest), round1(floor + 3), round1(toeZ - 3)],
      side: 1,
    });
  }
  const maxX = Math.max(foot.maxX, cxMid + widest) + ease + 2;
  return {
    kind: 'shoes',
    fn,
    solePrim,
    collarY,
    shoeKind: kind,
    bounds: { min: [-maxX, floor - sole - 1.5, heelZ - 2], max: [maxX, collarY + 3, toeZ + 2] },
    meta: { toeExtra: round1(toeZ - foot.maxZ), collarY: round1(collarY), kind, labels },
  };
}

export function shoeScene(sp) {
  return {
    bounds: sp.bounds,
    prepare(cx, cy, cz, hd) {
      if (cy - hd > sp.collarY + 2) return null;
      return {};
    },
    evalParts(_ctx, x, y, z) {
      const ax = x < 0 ? -x : x;
      const upper = sp.fn(ax, y, z);
      const sole = evalPrim(sp.solePrim, ax, y, z);
      // 샌들은 발등 덮개를 낮게(목 높이에서 자름)
      return { surf: smin(upper, sole, 0.5), cut: y - sp.collarY };
    },
  };
}
