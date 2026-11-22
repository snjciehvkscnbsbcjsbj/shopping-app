// 서버가 받아 온 상품 페이지 HTML(문자열) → normalizeImport가 읽는 raw 모양.
// DOM 없이 정규식으로 읽으므로 meta, JSON-LD, <script type="application/json">, <table>, <img>만 봄.
// (자바스크립트로 나중에 그려지는 내용은 못 읽음 → 그럴 땐 북마클릿을 씀)

const MAX_JSON = 3_000_000;

export function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

const text = (html) => decodeEntities(String(html ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-\w:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? '');
  }
  return out;
}

function parseJson(s) {
  if (!s || s.length > MAX_JSON) return null;
  try {
    return JSON.parse(s.trim());
  } catch {
    return null;
  }
}

export function extractFromHtml(html, url) {
  const src = String(html ?? '');
  const meta = {};
  for (const m of src.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property || a.name || a.itemprop || '').toLowerCase();
    if (key && a.content != null && !(key in meta)) meta[key] = a.content;
  }

  const jsonLd = [];
  const appData = [];
  for (const m of src.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const a = attrs(`<x ${m[1]}>`);
    const type = (a.type || '').toLowerCase();
    if (type === 'application/ld+json') {
      const j = parseJson(m[2]);
      if (j) jsonLd.push(j);
    } else if (type === 'application/json' || a.id === '__NEXT_DATA__') {
      const j = parseJson(m[2]);
      if (j) appData.push(j);
    }
  }

  const tables = [];
  for (const t of src.matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    const rows = [];
    for (const r of t[0].matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
      const cells = [...r[0].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => text(c[1]));
      if (cells.length) rows.push(cells);
    }
    if (rows.length >= 2) tables.push(rows);
    if (tables.length >= 20) break;
  }

  const images = [];
  for (const m of src.matchAll(/<img\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    let s = a['data-src'] || a['data-original'] || a.src || '';
    if (s.startsWith('//')) s = `https:${s}`;
    try {
      s = new URL(s, url).href;
    } catch {
      continue;
    }
    images.push({ src: s, alt: a.alt || '', width: Number(a.width) || 0, height: Number(a.height) || 0 });
    if (images.length >= 200) break;
  }

  const title = text(src.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  return { url, title, meta, jsonLd, appData, breadcrumbs: [], tables, images };
}
