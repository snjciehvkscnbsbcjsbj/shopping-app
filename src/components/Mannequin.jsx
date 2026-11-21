import { useId, useMemo } from 'react';
import {
  mannequinShapes,
  garmentShapes,
  garmentWrinkles,
  fitLabels,
  VIEWBOX,
  FLOOR_Y,
  RULER_MAX,
  LABEL,
} from '../lib/mannequinGeometry.js';
import { shade, isLight, DEFAULT_GARMENT_COLOR } from '../lib/colors.js';

// 매장용 흰색 무광 마네킹 (왼쪽 위 광원 → 오른쪽이 어두움)
const SKIN = { light: '#fdfcfa', base: '#f0ede7', shadow: '#d9d3c9', deep: '#c9c2b6', line: '#bfb8ac' };
const LABEL_STYLE = {
  tight: { fill: '#fdecec', stroke: '#e5484d', text: '#b42318' },
  loose: { fill: '#e8f0fe', stroke: '#3b82f6', text: '#1d4ed8' },
  fit: { fill: '#f2f3f5', stroke: '#9ca3af', text: '#4b5563' },
};

/**
 * 정면 SVG 마네킹. garment(상의 사이즈 실측)를 주면 불투명한 천으로 입히고,
 * fit(predictFit 결과)에 따라 주름을 그리며, showFitLabels면 부위별 라벨을 지시선으로 붙임.
 */
export default function Mannequin({ body, height, gender, muscular, garment, color = DEFAULT_GARMENT_COLOR, fit, showFitLabels = true }) {
  const uid = useId().replace(/:/g, '');
  const id = (name) => `${uid}-${name}`;
  const url = (name) => `url(#${id(name)})`;
  const opts = { gender, muscular };

  const m = useMemo(() => mannequinShapes(body, height, opts), [body, height, gender, muscular]); // eslint-disable-line react-hooks/exhaustive-deps
  const g = useMemo(() => (garment ? garmentShapes(body, height, garment, opts) : null), [body, height, garment, gender, muscular]); // eslint-disable-line react-hooks/exhaustive-deps
  const wrinkles = useMemo(() => (g ? garmentWrinkles(g, fit) : null), [g, fit]);
  const labels = useMemo(() => (g && showFitLabels ? fitLabels(g, fit) : []), [g, fit, showFitLabels]);

  const light = isLight(color);
  const cloth = {
    light: shade(color, 0.16),
    base: color,
    shadow: shade(color, light ? -0.14 : -0.22),
    line: shade(color, light ? -0.32 : -0.38),
    fold: shade(color, light ? -0.3 : -0.42),
    highlight: shade(color, light ? 0.6 : 0.3),
  };
  const top = FLOOR_Y - height;

  return (
    <figure className="mannequin">
      <svg viewBox={`${VIEWBOX.x} ${VIEWBOX.y} ${VIEWBOX.width} ${VIEWBOX.height}`} role="img" aria-label="체형 마네킹">
        <defs>
          {/* 몸: 부위마다 왼쪽 밝음 → 오른쪽 음영 (원통 느낌) */}
          <linearGradient id={id('skin')} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor={SKIN.light} />
            <stop offset="0.42" stopColor={SKIN.base} />
            <stop offset="0.82" stopColor={SKIN.shadow} />
            <stop offset="1" stopColor={SKIN.deep} />
          </linearGradient>
          <radialGradient id={id('head')} cx="0.38" cy="0.32" r="0.75">
            <stop offset="0" stopColor={SKIN.light} />
            <stop offset="0.55" stopColor={SKIN.base} />
            <stop offset="1" stopColor={SKIN.shadow} />
          </radialGradient>
          {/* 옷: 전체 기준 한 방향 음영(몸판·소매 경계가 안 보이게) + 부위별 원통 음영 덧칠 */}
          <linearGradient id={id('cloth')} gradientUnits="userSpaceOnUse" x1="-45" x2="45" y1="0" y2="0">
            <stop offset="0" stopColor={cloth.light} />
            <stop offset="0.45" stopColor={cloth.base} />
            <stop offset="1" stopColor={cloth.shadow} />
          </linearGradient>
          <linearGradient id={id('metal')} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#8e949b" />
            <stop offset="0.3" stopColor="#e7e9ec" />
            <stop offset="0.55" stopColor="#b5bac0" />
            <stop offset="1" stopColor="#6b7178" />
          </linearGradient>
          <filter id={id('blur')} x="-50%" y="-200%" width="200%" height="500%">
            <feGaussianBlur stdDeviation="1.3" />
          </filter>
          <filter id={id('soft')} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="0.9" />
          </filter>
          {g && (
            <>
              <clipPath id={id('clip-panel')}>
                <path d={g.panel} />
              </clipPath>
              <clipPath id={id('clip-sleeves')}>
                {g.sleeveTubes.map((d, i) => <path key={i} d={d} />)}
              </clipPath>
            </>
          )}
        </defs>

        <Ruler height={height} top={top} />

        {/* 바닥 그림자 + 받침대 */}
        <ellipse {...m.shadow} fill="#000" opacity="0.16" filter={url('blur')} />
        <ellipse {...m.stand.plateEdge} fill="#5f656c" />
        <ellipse {...m.stand.plate} fill={url('metal')} />
        <rect {...m.stand.rod} rx="0.4" fill={url('metal')} />

        {/* 몸 (뒤→앞 순서) */}
        <g stroke={SKIN.line} strokeWidth="0.25" strokeLinejoin="round">
          {m.legs.map((d, i) => <path key={i} d={d} fill={url('skin')} />)}
          <Details list={m.details.legs} color={SKIN.deep} />
          <path d={m.torso} fill={url('skin')} />
          <Details list={m.details.torso} color={SKIN.deep} />
          <path d={m.head} fill={url('head')} />
        </g>

        {/* 옷 몸판 (팔보다 뒤) */}
        {g && (
          <g>
            <path d={g.panel} fill={url('cloth')} />
            <g clipPath={url('clip-panel')}>
              {/* 입체감: 가장자리 안쪽 그늘(오른쪽 더 진하게) + 소매가 몸판에 드리우는 그림자 */}
              <path d={g.panel} fill="none" stroke={cloth.shadow} strokeWidth="3.2" opacity={light ? 0.55 : 0.45} filter={url('soft')} />
              <path d={g.panel} fill="none" stroke={cloth.shadow} strokeWidth="3" opacity="0.5" filter={url('soft')} transform="translate(-1.6 0)" />
              {g.sleeveTubes.map((d, i) => (
                <path key={i} d={d} fill="#000" opacity={light ? 0.1 : 0.18} filter={url('soft')} transform="translate(0.8 1.2)" />
              ))}
              <Folds list={wrinkles.panel} dark={cloth.fold} light={cloth.highlight} />
              <path d={g.hemStitch} fill="none" stroke={cloth.line} strokeWidth="0.18" strokeDasharray="0.6 0.5" opacity="0.7" />
            </g>
            <path d={g.panel} fill="none" stroke={cloth.line} strokeWidth="0.3" strokeLinejoin="round" />
            <path d={g.neckline} fill="none" stroke={cloth.shadow} strokeWidth="1.3" strokeLinecap="butt" />
            <path d={g.neckline} fill="none" stroke={cloth.line} strokeWidth="0.25" />
            <path d={g.necklineInner} fill="none" stroke={cloth.line} strokeWidth="0.18" opacity="0.6" />
          </g>
        )}

        {/* 팔·손 */}
        <g stroke={SKIN.line} strokeWidth="0.25" strokeLinejoin="round">
          {m.arms.map((d, i) => <path key={i} d={d} fill={url('skin')} />)}
          {m.hands.map((d, i) => <path key={i} d={d} fill={url('skin')} />)}
          <Details list={m.details.arms} color={SKIN.deep} />
        </g>

        {/* 소매 (팔보다 앞) */}
        {g && (
          <g>
            {/* 채우기는 선 없이, 윤곽선은 보이는 가장자리만 */}
            {g.sleeves.map((d, i) => <path key={i} d={d} fill={url('cloth')} />)}
            <g clipPath={url('clip-sleeves')}>
              {/* 소매 원통 음영: 바깥·안쪽 가장자리를 따라 안쪽 그늘 (소매 몸통 영역으로 clip) */}
              {g.sleeveOutlines.map((d, i) => (
                <path key={i} d={d} fill="none" stroke={cloth.shadow} strokeWidth="2.4" opacity={light ? 0.6 : 0.5} filter={url('soft')} />
              ))}
            </g>
            {g.sleeveOutlines.map((d, i) => (
              <path key={i} d={d} fill="none" stroke={cloth.line} strokeWidth="0.3" strokeLinejoin="round" />
            ))}
            <g clipPath={url('clip-sleeves')}>
              <Folds list={wrinkles.sleeves} dark={cloth.fold} light={cloth.highlight} />
              {g.cuffStitches.map((d, i) => (
                <path key={i} d={d} stroke={cloth.line} strokeWidth="0.18" strokeDasharray="0.6 0.5" opacity="0.7" />
              ))}
            </g>
            {g.seams.map((d, i) => (
              <path key={i} d={d} fill="none" stroke={cloth.line} strokeWidth="0.22" opacity="0.8" />
            ))}
          </g>
        )}

        {/* 핏 라벨 */}
        {labels.map((l) => {
          const s = LABEL_STYLE[l.status];
          return (
            <g key={l.part} className="fit-label">
              <polyline points={l.leader} fill="none" stroke={s.stroke} strokeWidth="0.3" />
              <circle cx={l.anchor.x} cy={l.anchor.y} r="0.8" fill={s.stroke} stroke="#fff" strokeWidth="0.25" />
              <rect {...l.box} rx="1.4" fill={s.fill} stroke={s.stroke} strokeWidth="0.3" />
              <text
                x={l.box.x + l.box.width / 2}
                y={l.box.y + l.box.height / 2 + LABEL.fontSize * 0.36}
                fontSize={LABEL.fontSize}
                textAnchor="middle"
                fill={s.text}
                fontWeight="600"
              >
                {l.text}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

/** 몸 윤곽 디테일(쇄골·근육 등): 아주 옅은 선 */
function Details({ list, color }) {
  return list.map((l, i) => (
    <path key={i} d={l.d} fill="none" stroke={color} strokeWidth="0.3" strokeLinecap="round" opacity={l.opacity} />
  ));
}

/** 주름: 넓고 옅은 그늘 + 가는 골 + 왼쪽 위로 살짝 비낀 밝은 능선 */
function Folds({ list, dark, light }) {
  return list.map((w, i) => (
    <g key={i} fill="none" strokeLinecap="round">
      <path d={w.d} stroke={dark} strokeWidth="1.4" opacity={w.opacity * 0.22} />
      <path d={w.d} stroke={light} strokeWidth="0.45" opacity={w.opacity * 0.9} transform="translate(-0.5 -0.2)" />
      <path d={w.d} stroke={dark} strokeWidth="0.32" opacity={w.opacity} />
    </g>
  ));
}

/** 발끝 0cm부터 RULER_MAX까지 키 눈금 + 현재 키 표시 */
function Ruler({ height, top }) {
  const x = VIEWBOX.x + 8;
  const ticks = [];
  for (let h = 0; h <= RULER_MAX; h += 5) {
    const y = FLOOR_Y - h;
    const major = h % 10 === 0;
    ticks.push(
      <g key={h}>
        <line x1={x} x2={x + (major ? 3 : 1.5)} y1={y} y2={y} />
        {major && (
          <text x={x - 0.8} y={y + 0.9} textAnchor="end" stroke="none">
            {h}
          </text>
        )}
      </g>,
    );
  }
  return (
    <g className="ruler" stroke="#c4c8ce" strokeWidth="0.2" fill="#8b9098" fontSize="2.5">
      <line x1={x} x2={x} y1={FLOOR_Y} y2={FLOOR_Y - RULER_MAX} />
      {ticks}
      <line x1={VIEWBOX.x} x2={-VIEWBOX.x} y1={FLOOR_Y} y2={FLOOR_Y} />
      <line x1={x} x2={-12} y1={top} y2={top} strokeDasharray="1 0.8" stroke="#9aa0a8" />
      <text x={x + 4} y={top - 1} fontSize="3" fill="#4b5563" stroke="none" fontWeight="600">
        {Number(height).toFixed(0)}cm
      </text>
    </g>
  );
}
