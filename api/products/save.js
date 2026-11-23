// POST /api/products/save — 등록 화면에서 확인한 초안을 data/products.json에 추가(같은 상품이면 교체)
//   { draft }
import { draftToProduct, validateDraft } from '../../src/lib/productImport/toProduct.js';
import { saveProduct } from '../_lib/catalogStore.js';
import { isHosted, HOSTED_SAVE_OFF } from '../_lib/deploy.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 지원합니다.' });
  if (isHosted()) return res.status(403).json({ error: HOSTED_SAVE_OFF, hostedOff: true });
  const draft = req.body?.draft;
  const errors = validateDraft(draft);
  if (errors.length) return res.status(400).json({ error: errors.join(' '), errors });
  try {
    const product = draftToProduct(draft);
    const { replaced, count } = await saveProduct(product);
    return res.status(200).json({ product, replaced, count });
  } catch (e) {
    const readOnly = /EROFS|EACCES|EPERM/.test(e.code ?? '');
    return res.status(500).json({ error: readOnly ? '이 환경에서는 파일을 저장할 수 없습니다(로컬 npm run dev에서 저장하세요).' : e.message });
  }
}
