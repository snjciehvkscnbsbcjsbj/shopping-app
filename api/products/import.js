// POST /api/products/import — 상품 페이지 1개 → 등록 화면 초안.
//   { raw }  : 북마클릿이 사용자가 연 페이지에서 읽어 보낸 원자료 (사이트에 추가 요청 없음)
//   { url }  : 링크 1개를 서버가 한 번만 받아 와서 읽음 (다른 페이지는 따라가지 않음)
// 원자료는 초안을 만드는 데만 쓰고 저장하지 않음.
import { normalizeImport } from '../../src/lib/productImport/normalize.js';
import { extractFromHtml } from '../../src/lib/productImport/htmlExtract.js';
import { fetchLimited } from '../_lib/safeFetch.js';
import { isHosted, HOSTED_FETCH_OFF } from '../_lib/deploy.js';

const BLOCKED_HINT = '사이트가 서버의 요청을 막았습니다. 브라우저에서 상품 페이지를 열고 북마클릿을 눌러 주세요.';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 지원합니다.' });
  const { raw, url } = req.body ?? {};
  try {
    if (raw && typeof raw === 'object') {
      return res.status(200).json({ draft: normalizeImport(raw), via: 'bookmarklet' });
    }
    if (typeof url === 'string' && url.trim()) {
      // 배포판에서는 서버가 외부 페이지를 대신 가져오지 않음(남의 사이트를 우리 서버가 긁는 통로가 되지 않게)
      if (isHosted()) return res.status(403).json({ error: HOSTED_FETCH_OFF, hostedOff: true });
      let page;
      try {
        page = await fetchLimited(url.trim(), {
          maxBytes: 6_000_000,
          accept: /text\/html|application\/xhtml/,
          headers: { Accept: 'text/html', 'Accept-Language': 'ko-KR,ko;q=0.9' },
        });
      } catch (e) {
        const blocked = [401, 403, 429, 503].includes(e.status);
        return res.status(502).json({ error: blocked ? `${e.message}. ${BLOCKED_HINT}` : e.message, blocked });
      }
      const html = page.buffer.toString('utf8');
      if (/cf-chl|challenge-platform|Attention Required/i.test(html.slice(0, 20000))) {
        return res.status(502).json({ error: BLOCKED_HINT, blocked: true });
      }
      const draft = normalizeImport(extractFromHtml(html, page.finalUrl));
      return res.status(200).json({ draft, via: 'url' });
    }
    return res.status(400).json({ error: '상품 링크(url) 또는 북마클릿 자료(raw)가 필요합니다.' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
