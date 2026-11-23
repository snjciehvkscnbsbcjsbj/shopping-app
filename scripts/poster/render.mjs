#!/usr/bin/env node
/**
 * A2 포스터 렌더 + 검증 (.claude/skills/a2-poster/SKILL.md)
 *
 *   node scripts/poster/render.mjs poster/onme onme-poster https://배포주소
 *
 * - poster/<이름>/index.html 의 {{ROOT}} {{URL_TEXT}} {{QR}} {{COMBOS}} {{COMBOS_NOTE}} 를 채워
 *   headless Chrome으로 output/poster/<출력이름>-A2.pdf(배경 포함)와 -A2.png(2배 미리보기)를 만듦
 * - 주소가 없으면 QR을 만들지 않고 미리보기 초안(-A2.draft.png)만 만듦(가짜 주소 금지)
 * - 검증: 글자 넘침·잘림·포스터 밖·안전 여백, PDF 쪽 수·크기, QR 디코딩(렌더 결과·SVG 원본)·인쇄 크기
 * 크롬 경로: CHROME_PATH 환경 변수(없으면 Windows 기본 설치 경로)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [dirArg = 'poster/onme', outName = 'onme-poster', url = ''] = process.argv.slice(2);
const OUT_DIR = path.join(ROOT, 'output', 'poster');
const MM = 96 / 25.4; // CSS px per mm
const W_MM = 420, H_MM = 594, SAFE_MM = 15, QR_MIN_MM = 60;
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const problems = [];
const fail = (msg) => problems.push(msg);
const log = (msg) => console.log(msg);

// 숫자 강조: bodyAxes.json에서 체형 조합 수 계산(성별 × 축별 단계 수의 곱)
const axes = JSON.parse(readFileSync(path.join(ROOT, 'data', 'bodyAxes.json'), 'utf8'));
const genders = Object.keys(axes.genders).length;
const levels = axes.axes.map((a) => a.levels.length);
const combos = genders * levels.reduce((a, b) => a * b, 1);
const allSame = levels.every((n) => n === levels[0]);
const combosNote = `성별 ${genders} × 체형 축 ${levels.length}개${allSame ? `(각 ${levels[0]}단계)` : ''} · 키 ${axes.height.min}~${axes.height.max}cm는 별도`;
log(`체형 조합: ${combos.toLocaleString('ko-KR')}가지 = ${genders} × ${levels.join(' × ')}`);

// QR: 실제 주소만. 오류 정정 M, 여백 4모듈, SVG
let qrSvg = '';
if (url) {
  if (!/^https?:\/\/[^\s]+$/.test(url)) {
    console.error(`주소 형식이 이상합니다: ${url}`);
    process.exit(2);
  }
  qrSvg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 4, color: { dark: '#000000', light: '#ffffff' } });
}

const tpl = readFileSync(path.join(ROOT, dirArg, 'index.html'), 'utf8');
const html = tpl
  .replaceAll('{{ROOT}}', pathToFileURL(ROOT + path.sep).href)
  .replaceAll('{{URL_TEXT}}', url ? url.replace(/^https?:\/\//, '') : '배포 주소 입력 대기')
  .replaceAll('{{QR}}', url ? qrSvg : '<div class="qr-missing">배포 주소를 받으면<br />QR이 들어가요</div>')
  .replaceAll('{{COMBOS}}', combos.toLocaleString('ko-KR'))
  .replaceAll('{{COMBOS_NOTE}}', combosNote);
if (/\{\{[A-Z_]+\}\}/.test(html)) fail(`채우지 않은 자리표시가 남음: ${html.match(/\{\{[A-Z_]+\}\}/)[0]}`);

mkdirSync(OUT_DIR, { recursive: true });
const buildHtml = path.join(OUT_DIR, `${outName}.build.html`);
writeFileSync(buildHtml, html);
const pdfPath = path.join(OUT_DIR, `${outName}-A2.pdf`);
const pngPath = path.join(OUT_DIR, url ? `${outName}-A2.png` : `${outName}-A2.draft.png`);

if (!existsSync(CHROME)) {
  console.error(`Chrome을 찾지 못했습니다: ${CHROME} (CHROME_PATH 환경 변수로 지정)`);
  process.exit(2);
}
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files'] });
let qrBox = null;
try {
  const page = await browser.newPage();
  const W = Math.round(W_MM * MM), H = Math.round(H_MM * MM);
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(buildHtml).href, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);

  // 폰트·이미지 로딩 확인
  const assets = await page.evaluate(() => ({
    pretendard: document.fonts.check('700 20px Pretendard'),
    brokenImages: [...document.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => i.getAttribute('src')),
  }));
  if (!assets.pretendard) fail('Pretendard 폰트가 로드되지 않음');
  for (const s of assets.brokenImages) fail(`이미지 로드 실패: ${s}`);

  // 넘침·잘림·포스터 밖·안전 여백
  const layout = await page.evaluate(
    ({ MM, SAFE_MM }) => {
      const poster = document.getElementById('poster');
      const pr = poster.getBoundingClientRect();
      const out = [];
      const name = (e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''}${e.textContent ? ` "${e.textContent.trim().slice(0, 18)}"` : ''}`;
      if (poster.scrollHeight > poster.clientHeight + 1) out.push(`포스터 내용이 세로로 ${((poster.scrollHeight - poster.clientHeight) / MM).toFixed(1)}mm 넘침`);
      for (const e of poster.querySelectorAll('*')) {
        if (e.closest('svg') && e.tagName.toLowerCase() !== 'svg') continue;
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const cs = getComputedStyle(e);
        if (cs.overflow !== 'visible' && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) && e.tagName.toLowerCase() !== 'img') out.push(`잘림(내용이 상자보다 큼): ${name(e)}`);
        if (r.right > pr.right + 0.5 || r.bottom > pr.bottom + 0.5 || r.left < pr.left - 0.5 || r.top < pr.top - 0.5) out.push(`포스터 밖: ${name(e)}`);
        const safe = SAFE_MM * MM;
        const isText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (isText && (r.left < pr.left + safe - 0.5 || r.right > pr.right - safe + 0.5 || r.top < pr.top + safe - 0.5 || r.bottom > pr.bottom - safe + 0.5)) out.push(`안전 여백(${SAFE_MM}mm) 침범: ${name(e)}`);
      }
      // 글자 줄 수: 한 줄짜리로 의도한 제목이 두 줄로 꺾였는지
      for (const sel of ['.problem h2', '.cta-title', '.tagline', '.step-name']) {
        for (const e of poster.querySelectorAll(sel)) {
          const lh = parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.2;
          if (e.getBoundingClientRect().height > lh * 1.6) out.push(`줄바꿈됨(한 줄 예정): ${name(e)}`);
        }
      }
      const qr = poster.querySelector('.qr-box svg');
      const q = qr?.getBoundingClientRect();
      // 하단 남는 공간(헤더~하단 사이 큰 빈칸) 확인용
      const sections = [...poster.children].map((c) => ({ cls: c.className.split(' ')[0], top: (c.getBoundingClientRect().top - pr.top) / MM, h: c.getBoundingClientRect().height / MM }));
      return { issues: out, qr: q ? { x: q.left - pr.left, y: q.top - pr.top, w: q.width, h: q.height } : null, sections };
    },
    { MM, SAFE_MM },
  );
  layout.issues.forEach(fail);
  qrBox = layout.qr;
  log('섹션 위치(mm): ' + layout.sections.map((s) => `${s.cls} ${s.top.toFixed(0)}+${s.h.toFixed(0)}`).join(' | '));
  for (let i = 1; i < layout.sections.length; i++) {
    const gap = layout.sections[i].top - (layout.sections[i - 1].top + layout.sections[i - 1].h);
    if (gap > 25) fail(`섹션 사이 빈 공간이 큼: ${layout.sections[i - 1].cls} → ${layout.sections[i].cls} ${gap.toFixed(0)}mm`);
  }

  await page.screenshot({ path: pngPath, clip: { x: 0, y: 0, width: W, height: H } });
  if (url) await page.pdf({ path: pdfPath, width: `${W_MM}mm`, height: `${H_MM}mm`, printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
} finally {
  await browser.close();
}
log(`PNG: ${path.relative(ROOT, pngPath)}`);

if (url) {
  // PDF: 1쪽, A2(1190.55 × 1683.78pt)
  const pdf = readFileSync(pdfPath).toString('latin1');
  const pages = (pdf.match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
  const box = pdf.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
  const [pw, ph] = box ? [Number(box[1]), Number(box[2])] : [0, 0];
  log(`PDF: ${path.relative(ROOT, pdfPath)} · ${pages}쪽 · ${(pw / 72 * 25.4).toFixed(1)}×${(ph / 72 * 25.4).toFixed(1)}mm`);
  if (pages !== 1) fail(`PDF 쪽 수가 ${pages}`);
  if (Math.abs(pw - 1190.55) > 1.5 || Math.abs(ph - 1683.78) > 1.5) fail(`PDF 크기가 A2가 아님: ${pw}×${ph}pt`);

  // QR: 렌더한 PNG에서 잘라 디코딩 + SVG 원본 디코딩 + 인쇄 크기
  const decode = async (buf) => {
    const { data, info } = await sharp(buf).flatten({ background: '#fff' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height)?.data ?? null;
  };
  if (!qrBox) fail('QR 영역을 찾지 못함');
  else {
    const s = 2; // deviceScaleFactor
    const pad = 4;
    const crop = await sharp(pngPath)
      .extract({ left: Math.max(0, Math.round((qrBox.x - pad) * s)), top: Math.max(0, Math.round((qrBox.y - pad) * s)), width: Math.round((qrBox.w + pad * 2) * s), height: Math.round((qrBox.h + pad * 2) * s) })
      .png()
      .toBuffer();
    const fromPng = await decode(crop);
    const fromSvg = await decode(await sharp(Buffer.from(qrSvg)).resize(800).png().toBuffer());
    const sizeMm = qrBox.w / MM;
    log(`QR: 인쇄 크기 ${sizeMm.toFixed(1)}mm · 렌더 디코딩 "${fromPng}" · SVG 디코딩 "${fromSvg}"`);
    if (fromPng !== url) fail(`QR(렌더) 디코딩 결과가 주소와 다름: ${fromPng}`);
    if (fromSvg !== url) fail(`QR(SVG) 디코딩 결과가 주소와 다름: ${fromSvg}`);
    if (sizeMm < QR_MIN_MM) fail(`QR 인쇄 크기가 ${QR_MIN_MM / 10}cm보다 작음: ${sizeMm.toFixed(1)}mm`);
    const modules = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules.size;
    log(`QR: ${modules}×${modules} 모듈 + 여백 4모듈 · 모듈 1칸 ${(sizeMm / (modules + 8)).toFixed(2)}mm · 오류 정정 M`);
  }
} else {
  log('주소가 없어 QR·PDF는 만들지 않았습니다(초안 PNG만). 주소를 받으면 세 번째 인자로 다시 실행하세요.');
}

if (problems.length) {
  console.log(`\n검증 실패 ${problems.length}건:`);
  for (const p of problems) console.log(` - ${p}`);
  process.exit(1);
}
console.log(url ? '\n검증 통과' : '\n레이아웃 검증 통과(QR·PDF 제외)');
