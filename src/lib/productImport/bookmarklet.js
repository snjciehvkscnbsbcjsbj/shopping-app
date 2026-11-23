// 북마클릿: 사용자가 브라우저에서 직접 연 상품 페이지 1개에서 '이미 화면에 있는' 정보만 읽어
// 로컬 앱(localhost) 등록 화면으로 넘김. 사이트에 추가 요청을 보내거나 다른 페이지로 이동하지 않음.
//
// 전달 방식: 북마클릿이 로컬 앱 등록 화면을 새 창으로 열고(window.open), 그 창이 준비됐다고 알리면
// postMessage로 원자료를 넘김. 쇼핑몰 페이지의 CSP(connect-src)에 막히지 않도록 fetch를 쓰지 않음.
// 등록 화면이 받은 원자료를 /api/products/import로 보내 초안을 만듦.

export const IMPORT_QUERY = 'import=bookmarklet';
export const MSG_READY = 'fit-import-ready';
export const MSG_DATA = 'fit-import';

/**
 * 쇼핑몰 페이지 안에서 실행되는 함수. 바깥 변수를 쓰면 안 됨(문자열로 바뀌어 북마크에 들어감).
 * @param {string} appOrigin 예: http://localhost:5173
 */
export function pageCollector(appOrigin) {
  var d = document;
  var clean = function (s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  };
  var meta = {};
  d.querySelectorAll('meta').forEach(function (m) {
    var k = (m.getAttribute('property') || m.getAttribute('name') || m.getAttribute('itemprop') || '').toLowerCase();
    if (k && !(k in meta)) meta[k] = m.getAttribute('content') || '';
  });
  var jsonLd = [];
  var appData = [];
  d.querySelectorAll('script').forEach(function (s) {
    var t = (s.type || '').toLowerCase();
    var txt = s.textContent || '';
    if (txt.length > 3000000) return;
    try {
      if (t === 'application/ld+json') jsonLd.push(JSON.parse(txt));
      else if (t === 'application/json' || s.id === '__NEXT_DATA__') appData.push(JSON.parse(txt));
    } catch (e) {
      /* 깨진 JSON은 건너뜀 */
    }
  });
  var crumbs = [];
  d.querySelectorAll('nav[aria-label*="readcrumb"] a, [class*="readcrumb"] a, [class*="category" i] a').forEach(function (a) {
    var t = clean(a.textContent);
    if (t && t.length < 40 && crumbs.length < 20) crumbs.push(t);
  });
  var tables = [];
  d.querySelectorAll('table').forEach(function (t) {
    var rows = [];
    t.querySelectorAll('tr').forEach(function (r) {
      var cells = [];
      r.querySelectorAll('th,td').forEach(function (c) {
        cells.push(clean(c.textContent));
      });
      if (cells.length) rows.push(cells);
    });
    if (rows.length >= 2 && tables.length < 20) tables.push(rows);
  });
  d.querySelectorAll('[role="table"]').forEach(function (t) {
    var rows = [];
    t.querySelectorAll('[role="row"]').forEach(function (r) {
      var cells = [];
      r.querySelectorAll('[role="cell"],[role="columnheader"],[role="rowheader"],[role="gridcell"]').forEach(function (c) {
        cells.push(clean(c.textContent));
      });
      if (cells.length) rows.push(cells);
    });
    if (rows.length >= 2 && tables.length < 20) tables.push(rows);
  });
  // 색상·사이즈 옵션: 화면에 이미 그려진 글자만 읽음(옵션 창을 열거나 클릭하지 않음)
  var short = function (el) {
    var t = clean(el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.getAttribute('alt') || '');
    return t.length && t.length <= 30 ? t : '';
  };
  var push = function (list, t, max) {
    if (t && list.indexOf(t) < 0 && list.length < max) list.push(t);
  };
  var COLOR_KEY = /colou?r|컬러|색상/i;
  var SIZE_KEY = /size|사이즈/i;
  var keyOf = function (el) {
    return [el.getAttribute('class'), el.getAttribute('aria-label'), el.getAttribute('data-testid'), el.getAttribute('name'), el.id]
      .filter(Boolean)
      .join(' ');
  };
  var colorHints = { selected: [], labeled: [], listed: [] };
  var sizeHints = [];
  d.querySelectorAll('select').forEach(function (s) {
    var label = keyOf(s) + ' ' + clean(s.options[0] ? s.options[0].textContent : '');
    if (COLOR_KEY.test(label)) {
      if (s.selectedIndex > 0) push(colorHints.selected, clean(s.options[s.selectedIndex].textContent), 5);
      Array.prototype.forEach.call(s.options, function (o, i) {
        if (i > 0) push(colorHints.listed, clean(o.textContent), 20);
      });
    }
  });
  var COLOR_LABEL = /^(컬러|색상|colou?r)\s*[:：]?\s*(.{1,25})$/i;
  d.querySelectorAll('span,div,p,dt,dd,li,label,strong,em,button').forEach(function (el) {
    if (el.children.length > 2) return;
    var t = clean(el.textContent);
    if (!t || t.length > 40) return;
    var m = t.match(COLOR_LABEL);
    if (m && !/선택|select/i.test(m[2])) push(colorHints.labeled, m[2], 5);
  });
  d.querySelectorAll('[class],[aria-label],[data-testid]').forEach(function (box) {
    var k = keyOf(box);
    var isColor = COLOR_KEY.test(k);
    var isSize = !isColor && SIZE_KEY.test(k);
    if (!isColor && !isSize) return;
    box.querySelectorAll('li,button,[role="option"],[role="radio"],label,a').forEach(function (it) {
      var t = short(it);
      if (!t) return;
      if (isSize) return push(sizeHints, t, 40);
      var on =
        it.getAttribute('aria-selected') === 'true' ||
        it.getAttribute('aria-checked') === 'true' ||
        it.getAttribute('aria-pressed') === 'true' ||
        /(^|[\s_-])(selected|active|checked|on)([\s_-]|$)/i.test(it.getAttribute('class') || '');
      push(on ? colorHints.selected : colorHints.listed, t, on ? 5 : 20);
    });
  });
  var images = [];
  Array.prototype.forEach.call(d.images, function (im) {
    var src = im.currentSrc || im.src || '';
    if (/^https:\/\//.test(src) && images.length < 200) {
      images.push({ src: src, alt: clean(im.alt), width: im.naturalWidth || 0, height: im.naturalHeight || 0 });
    }
  });
  var raw = JSON.parse(
    JSON.stringify({
      url: location.href.split('#')[0],
      title: d.title,
      meta: meta,
      jsonLd: jsonLd,
      appData: appData,
      breadcrumbs: crumbs,
      tables: tables,
      images: images,
      colorHints: colorHints,
      sizeHints: sizeHints,
    }),
  );

  var win = window.open(appOrigin + '/?import=bookmarklet', 'fit-import');
  if (!win) {
    alert('팝업이 막혔어요. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.');
    return;
  }
  var sent = false;
  var onMessage = function (e) {
    if (e.origin !== appOrigin || !e.data || e.data.type !== 'fit-import-ready' || sent) return;
    sent = true;
    win.postMessage({ type: 'fit-import', raw: raw }, appOrigin);
    window.removeEventListener('message', onMessage);
  };
  window.addEventListener('message', onMessage);
  setTimeout(function () {
    if (!sent) {
      window.removeEventListener('message', onMessage);
      alert('로컬 앱(' + appOrigin + ')이 응답하지 않아요. npm run dev가 켜져 있는지 확인해 주세요.');
    }
  }, 20000);
}

/** 북마크 주소(javascript:…). appOrigin은 지금 앱이 떠 있는 주소 */
export function bookmarkletHref(appOrigin) {
  return `javascript:${encodeURIComponent(`(${pageCollector.toString()})(${JSON.stringify(appOrigin)});void 0`)}`;
}
