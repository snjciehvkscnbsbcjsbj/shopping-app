import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Environment, Lightformer, ContactShadows, Html } from '@react-three/drei';
import * as THREE from 'three';
import { useMeshWorker } from './useMeshWorker.js';
import { shade, isLight } from '../lib/colors.js';
import { spreadCloseLabels } from '../lib/body3d/garmentPlan.js';

const CM = 0.01; // 메시는 cm, 화면은 m
const VIEWS = [
  { id: 'front', label: '정면', azimuth: 0 },
  { id: 'q45', label: '45°', azimuth: Math.PI / 4 },
  { id: 'side', label: '측면', azimuth: Math.PI / 2 },
  { id: 'back', label: '후면', azimuth: Math.PI },
];
const BACKGROUNDS = { dark: '#18191c', light: '#eceef1' };

function toGeometry(mesh, color) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  if (mesh.shade && color) {
    // 주름 골짜기 음영: 꼭짓점 색(흰색 × shade)을 재질 색에 곱함
    const c = new Float32Array(mesh.shade.length * 3);
    for (let i = 0; i < mesh.shade.length; i++) c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = mesh.shade[i];
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  g.computeBoundingSphere();
  return g;
}

/** 천 재질: 거친 면 + sheen(결 방향 반사광). 어두운 천은 sheen을 밝게 해야 주름·형태가 보임 */
function makeClothMaterial(color = '#9ca1a8', { leather = false } = {}) {
  const dark = !isLight(color) && new THREE.Color(color).getHSL({}).l < 0.25;
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: leather ? 0.45 : dark ? 0.78 : 0.9,
    metalness: 0,
    sheen: leather ? 0.3 : 1,
    sheenRoughness: dark ? 0.45 : 0.7,
    sheenColor: new THREE.Color(shade(color, dark ? 0.55 : 0.35)),
    side: THREE.DoubleSide,
    vertexColors: true,
    envMapIntensity: dark ? 1.0 : 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/** 직전 체형 실루엣: 가장자리(빗각)일수록 진해지는 반투명 셰이더. 항상 위에 그려 몸 안쪽에 있어도 보임 */
function makeGhostMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; varying vec3 vN; varying vec3 vV;
      void main() {
        float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float a = 0.03 + 0.92 * pow(f, 2.6);
        gl_FragColor = vec4(uColor, a);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
}

/** 정면/측면/후면/45° 버튼: 카메라를 목표 방위각으로 부드럽게 돌림 */
function CameraRig({ controlsRef, targetAzimuth, onArrive, target }) {
  const { camera } = useThree();
  useFrame((_, dt) => {
    const controls = controlsRef.current;
    if (!controls) return;
    controls.target.set(...target);
    if (targetAzimuth == null) return;
    const offset = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    let diff = targetAzimuth - sph.theta;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const step = diff * Math.min(1, dt * 7);
    if (Math.abs(diff) < 0.002) {
      sph.theta = targetAzimuth;
      onArrive();
    } else sph.theta += step;
    // 옆에서 볼 때 위아래 각도는 수평 쪽으로 살짝 맞춤
    sph.phi += (Math.PI / 2 - 0.06 - sph.phi) * Math.min(1, dt * 4);
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
    controls.update();
  });
  return null;
}

/**
 * 3D 위치에 붙는 핏 라벨. 상자는 화면에서 몸 바깥쪽으로 펼침:
 * 회전해서 기준점이 몸 중심선의 왼쪽에 보이면 왼쪽, 오른쪽이면 오른쪽(뒤에서 봐도 겹치지 않게)
 */
const overlaps = (a, b) => a.l < b.r + 4 && a.r + 4 > b.l && a.t < b.b + 2 && a.b + 2 > b.t;

/**
 * 3D 위치에 붙는 핏 라벨. 상자는 화면에서 몸 바깥쪽으로 펼침:
 * 회전해서 기준점이 몸 중심선의 왼쪽에 보이면 왼쪽, 오른쪽이면 오른쪽(뒤에서 봐도 겹치지 않게)
 * 화면이 좁아(폰) 앞 라벨과 겹치거나 화면 밖으로 나가면 작은 점으로 접고, 점을 누르면 펼침.
 * registry: 라벨 번호 → 이번 프레임 화면 상자(앞 번호 라벨이 우선)
 */
function FitTag({ label, index, registry }) {
  const p = label.position.map((v) => v * CM);
  const [side, setSide] = useState(label.side);
  const [behind, setBehind] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  const { camera, size } = useThree();
  const tmp = useMemo(() => ({ a: new THREE.Vector3(), c: new THREE.Vector3() }), []);
  useEffect(() => () => registry.delete(index), [registry, index]);
  useFrame(() => {
    // 카메라 반대편(몸 뒤쪽)에 있는 기준점의 라벨은 흐리게
    const hx = p[0], hz = p[2];
    const hl = Math.hypot(hx, hz) || 1;
    const cl = Math.hypot(camera.position.x, camera.position.z) || 1;
    const isBehind = (hx * camera.position.x + hz * camera.position.z) / (hl * cl) < -0.25;
    if (isBehind !== behind) setBehind(isBehind);
    const v = tmp.a.set(p[0], p[1], p[2]).project(camera);
    let s = side;
    if (label.side !== 0) {
      const cx = tmp.c.set(0, p[1], 0).project(camera).x;
      s = Math.abs(v.x - cx) < 0.004 ? side : v.x > cx ? 1 : -1;
      if (s !== side) setSide(s);
    }
    // 화면 상자(px): 글자 수로 폭을 어림(12.5px 글자 + 여백)
    const sx = ((v.x + 1) / 2) * size.width, sy = ((1 - v.y) / 2) * size.height;
    const w = label.text.length * 12.5 + 22;
    const dy = label.nudge && s !== 0 ? label.nudge * 13 : 0;
    const rect =
      s === 0 ? { l: sx - w / 2, r: sx + w / 2, t: sy + 10, b: sy + 34 } : s === 1 ? { l: sx + 30, r: sx + 30 + w, t: sy - 12 + dy, b: sy + 12 + dy } : { l: sx - 30 - w, r: sx - 30, t: sy - 12 + dy, b: sy + 12 + dy };
    let hide = rect.l < 2 || rect.r > size.width - 2;
    for (const [j, o] of registry) if (j < index && !o.collapsed && overlaps(rect, o.rect)) hide = true;
    registry.set(index, { rect, collapsed: hide });
    if (hide !== collapsed) setCollapsed(hide);
  });
  const folded = collapsed && !open;
  return (
    <Html position={p} zIndexRange={[open ? 40 : 30, 0]} style={{ pointerEvents: 'none' }}>
      <div className={`tag3d ${label.status} side${side}${behind ? ' behind' : ''}${folded ? ' folded' : ''}${collapsed && open ? ' opened' : ''}`}>
        {collapsed ? (
          <button type="button" className="dot dot-btn" aria-label={open ? `${label.text} 접기` : `${label.text} 보기`} aria-expanded={open} onClick={() => setOpen((o) => !o)} />
        ) : (
          <i className="dot" />
        )}
        {/* nudge: 가까운 라벨끼리 겹치지 않게 글자 상자만 위(−1)/아래(+1)로 13px 이동(상자 끝은 연결선에 닿음) */}
        <span style={label.nudge && side !== 0 ? { transform: `translateY(calc(-50% + ${label.nudge * 13}px))` } : undefined}>{label.text}</span>
      </div>
    </Html>
  );
}

/**
 * 360° 회전 3D 마네킹. 몸은 MakeHuman 기반 마네킹을 치수에 맞춰 변형(Web Worker), 옷은 SDF → Surface Nets.
 * 여기서는 그리기만 함.
 */
export default function Mannequin3D({
  body,
  height,
  shape,
  referenceBody,
  garment,
  structure = 'soft',
  color,
  fit,
  showFitLabels = true,
  bottom = null, // { garment: 하의 실측, fit: predictBottomFit 결과, color }
  shoes = null, // { shoe: { mm, articleType }, fit: 사이즈 판정, color }
}) {
  const [view, setView] = useState('front');
  const [targetAzimuth, setTargetAzimuth] = useState(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [bg, setBg] = useState('dark');
  const [compare, setCompare] = useState(false);
  const controlsRef = useRef(null);

  const shapeObj = { gender: shape.gender, bodyFat: shape.bodyFat, torsoDepth: shape.torsoDepth, muscleMass: shape.muscleMass, shoulderFrame: shape.shoulderFrame, ...(shape.armDownDeg != null ? { armDownDeg: shape.armDownDeg } : {}), ...(shape.legacyArmGap ? { legacyArmGap: true } : {}), ...(shape.meshHands ? { meshHands: true } : {}) };
  const bodyKey = JSON.stringify([body, height, shapeObj]);
  const bodyPayload = useMemo(() => ({ body, height, shape: shapeObj }), [bodyKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const bodyRes = useMeshWorker('body', bodyPayload, bodyKey);

  const partsKey = (f) => f?.parts?.map((p) => [p.status, p.severity, p.tag]) ?? null;
  // 상의: 하의를 같이 입으면 하의 허리·엉덩이 위로 덮이게(under)
  const under = bottom ? { garment: bottom.garment } : null;
  const garmentKey = garment ? JSON.stringify([bodyKey, garment, structure, partsKey(fit), referenceBody, under]) : 'none';
  const garmentPayload = useMemo(
    () => (garment ? { body, height, shape: shapeObj, garment, structure, fit: fit ? { parts: fit.parts } : null, referenceBody, under } : null),
    [garmentKey], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const garmentRes = useMeshWorker('garment', garmentPayload, garmentKey);

  // 하의·신발: 각자 Worker에서 따로 만들어 화면을 막지 않음
  const bottomKey = bottom ? JSON.stringify([bodyKey, bottom.garment, partsKey(bottom.fit)]) : 'none';
  const bottomPayload = useMemo(
    () => (bottom ? { body, height, shape: shapeObj, garment: bottom.garment, fit: bottom.fit ? { parts: bottom.fit.parts } : null } : null),
    [bottomKey], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const bottomRes = useMeshWorker('bottom', bottomPayload, bottomKey);
  const shoesKey = shoes ? JSON.stringify([bodyKey, shoes.shoe, shoes.fit?.status, shoes.fit?.statusLabel]) : 'none';
  const shoesPayload = useMemo(
    () => (shoes ? { body, height, shape: shapeObj, shoe: shoes.shoe, fit: shoes.fit ? { status: shoes.fit.status, statusLabel: shoes.fit.statusLabel } : null } : null),
    [shoesKey], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const shoesRes = useMeshWorker('shoes', shoesPayload, shoesKey);

  const bodyGeom = useMemo(() => (bodyRes.result ? toGeometry(bodyRes.result.mesh) : null), [bodyRes.result]);
  const garmentGeom = useMemo(() => (garmentRes.result ? toGeometry(garmentRes.result.mesh, color) : null), [garmentRes.result, color]);
  const bottomGeom = useMemo(() => (bottom && bottomRes.result ? toGeometry(bottomRes.result.mesh, bottom.color) : null), [bottomRes.result, bottom?.color]); // eslint-disable-line react-hooks/exhaustive-deps
  const shoesGeom = useMemo(() => (shoes && shoesRes.result ? toGeometry(shoesRes.result.mesh, shoes.color) : null), [shoesRes.result, shoes?.color]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => bottomGeom?.dispose(), [bottomGeom]);
  useEffect(() => () => shoesGeom?.dispose(), [shoesGeom]);
  const bottomMat = useMemo(() => makeClothMaterial(bottom?.color), [bottom?.color]);
  const shoesMat = useMemo(() => makeClothMaterial(shoes?.color, { leather: true }), [shoes?.color]);

  // 직전 체형: 몸 메시가 새로 바뀔 때 이전 것을 보관(그보다 오래된 것은 GPU 메모리에서 해제)
  const [prevGeom, setPrevGeom] = useState(null);
  const lastGeomRef = useRef(null);
  useEffect(() => {
    if (!bodyGeom) return;
    const last = lastGeomRef.current;
    if (last && last !== bodyGeom) {
      setPrevGeom((old) => {
        if (old && old !== last) old.dispose();
        return last;
      });
    }
    lastGeomRef.current = bodyGeom;
  }, [bodyGeom]);
  useEffect(() => () => garmentGeom?.dispose(), [garmentGeom]);

  // 흰색·아이보리 같은 밝은 옷을 입히면 마네킹을 따뜻한 회베이지로 낮춰 옷 실루엣이 드러나게(2D와 같은 방식)
  const lightCloth = (!!garment && isLight(color ?? '#9ca1a8')) || (!!bottom && isLight(bottom.color ?? '#9ca1a8'));
  const bodyMat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: lightCloth ? '#bdb5a9' : '#f6f6f4',
        roughness: 0.3,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.07,
        envMapIntensity: 1.35,
      }),
    [lightCloth],
  );
  const clothMat = useMemo(() => makeClothMaterial(color ?? '#9ca1a8'), [color]);
  const ghostMat = useMemo(() => makeGhostMaterial(bg === 'dark' ? '#ff9a4d' : '#e8590c'), [bg]);

  const targetY = height * 0.52 * CM;
  const target = [0, targetY, 0];
  // 상의·하의·신발 라벨을 합쳐 같은 쪽에서 가까운 것끼리 다시 벌림
  // 라벨 화면 상자 모음(겹치면 접기). 라벨 목록이 바뀌면 새로
  const tagRegistry = useMemo(() => new Map(), [garmentRes.result, bottomRes.result, shoesRes.result, showFitLabels]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels = useMemo(() => {
    if (!showFitLabels) return [];
    const all = [
      ...(garment ? garmentRes.result?.meta?.labels ?? [] : []),
      ...(bottom ? bottomRes.result?.meta?.labels ?? [] : []),
      ...(shoes ? shoesRes.result?.meta?.labels ?? [] : []),
    ].map(({ nudge, ...l }) => ({ ...l }));
    return spreadCloseLabels(all);
  }, [showFitLabels, garment, bottom, shoes, garmentRes.result, bottomRes.result, shoesRes.result]);
  const busy = bodyRes.busy || garmentRes.busy || bottomRes.busy || shoesRes.busy;
  const lift = garment ? garmentRes.result?.meta?.frontLift : null;

  const goView = (v) => {
    setView(v.id);
    setAutoRotate(false);
    setTargetAzimuth(v.azimuth);
  };

  return (
    <figure className={`mannequin3d bg-${bg}`}>
      <div className="canvas-wrap">
        <Canvas
          shadows={false}
          dpr={[1, 2]}
          camera={{ position: [0, targetY + 0.15, 4.4], fov: 28, near: 0.05, far: 50 }}
          gl={{ antialias: true, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1.0, outputColorSpace: THREE.SRGBColorSpace }}
        >
          <color attach="background" args={[BACKGROUNDS[bg]]} />
          <ambientLight intensity={0.18} />
          <directionalLight position={[2.4, 4, 3.2]} intensity={1.25} />
          <directionalLight position={[-3, 2.2, 1.5]} intensity={0.35} />
          <directionalLight position={[0, 2.5, -4]} intensity={0.55} />
          <Environment resolution={256} frames={1}>
            {/* 스튜디오 소프트박스: 유광 표면에 길쭉한 하이라이트가 비치게 */}
            <Lightformer form="rect" intensity={2.2} position={[0, 4, 1]} scale={[4, 2.5, 1]} rotation-x={Math.PI / 2} />
            <Lightformer form="rect" intensity={1.6} position={[-3, 1.5, 2]} scale={[0.6, 4, 1]} rotation-y={Math.PI / 3} />
            <Lightformer form="rect" intensity={1.6} position={[3, 1.5, 2]} scale={[0.6, 4, 1]} rotation-y={-Math.PI / 3} />
            <Lightformer form="rect" intensity={0.9} position={[0, 1.5, -4]} scale={[3, 3, 1]} />
            <Lightformer form="ring" intensity={0.6} position={[0, -2, 2]} scale={2} rotation-x={-Math.PI / 2} color="#cfd6e0" />
          </Environment>

          <group scale={CM}>
            {bodyGeom && <mesh geometry={bodyGeom} material={bodyMat} />}
            {shoesGeom && <mesh geometry={shoesGeom} material={shoesMat} renderOrder={1} />}
            {bottomGeom && <mesh geometry={bottomGeom} material={bottomMat} renderOrder={1} />}
            {garmentGeom && <mesh geometry={garmentGeom} material={clothMat} renderOrder={2} />}
            {compare && prevGeom && <mesh geometry={prevGeom} material={ghostMat} renderOrder={10} />}
          </group>
          {labels.map((l, i) => (
            <FitTag key={l.part} label={l} index={i} registry={tagRegistry} />
          ))}

          <ContactShadows position={[0, 0.001, 0]} opacity={bg === 'dark' ? 0.75 : 0.45} scale={2.6} blur={2.2} far={1.4} resolution={512} color="#000" />
          <OrbitControls
            ref={controlsRef}
            makeDefault
            enablePan={false}
            target={target}
            minPolarAngle={Math.PI / 2 - 0.5}
            maxPolarAngle={Math.PI / 2 + 0.16}
            minDistance={1.3}
            maxDistance={6.5}
            autoRotate={autoRotate}
            autoRotateSpeed={2.2}
            onStart={() => setTargetAzimuth(null)}
          />
          <CameraRig controlsRef={controlsRef} targetAzimuth={targetAzimuth} target={target} onArrive={() => setTargetAzimuth(null)} />
        </Canvas>

        <div className="viewer-top">
          <div className="seg" role="group" aria-label="보기 방향">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" className={view === v.id ? 'on' : ''} onClick={() => goView(v)}>
                {v.label}
              </button>
            ))}
          </div>
          <div className="seg">
            <button type="button" className={autoRotate ? 'on' : ''} onClick={() => setAutoRotate((a) => !a)} aria-pressed={autoRotate}>
              자동 회전
            </button>
            <button
              type="button"
              className={compare ? 'on' : ''}
              onClick={() => setCompare((c) => !c)}
              aria-pressed={compare}
              title="체형을 바꾸면 직전 체형을 반투명 실루엣으로 겹쳐 보여줘요"
            >
              체형 비교
            </button>
            <button type="button" onClick={() => setBg((b) => (b === 'dark' ? 'light' : 'dark'))} title="배경 바꾸기">
              {bg === 'dark' ? '밝은 배경' : '어두운 배경'}
            </button>
          </div>
        </div>

        <div className="viewer-bottom">
          <span>
            가슴 두께 <b>{body.chestDepth}cm</b> · 배 두께 <b>{body.bellyDepth}cm</b>
          </span>
          {showFitLabels && lift >= 1.5 && <span className="lift">앞 기장 들림 +{lift}cm</span>}
          {compare && <span className="ghost-note">{prevGeom ? '주황 윤곽 = 직전 체형' : '체형을 바꾸면 직전 체형이 겹쳐 보여요'}</span>}
          <span className="status">
            {busy
              ? '모양 계산 중…'
              : bodyRes.result
                ? `생성 ${Math.round(Math.max(bodyRes.result.ms, garmentRes.result?.ms ?? 0, bottomRes.result?.ms ?? 0, shoesRes.result?.ms ?? 0))}ms`
                : ''}
          </span>
        </div>
        {(bodyRes.error || garmentRes.error || bottomRes.error || shoesRes.error) && <p className="viewer-error">3D 모양을 만들지 못했어요. 2D 정면 보기로 확인해 주세요.</p>}
      </div>
    </figure>
  );
}
