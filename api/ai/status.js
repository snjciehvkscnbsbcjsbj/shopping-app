// GET /api/ai/status — AI를 쓸 수 있는지만 알려 줌(키 값·이름은 내보내지 않음).
// 배포판(키 없음)이면 { ai: false } → 화면은 규칙 기반·예시 사진 모드로.
import { aiStatus } from '../_lib/aiClient.js';
import { isHosted } from '../_lib/deploy.js';

export default function handler(req, res) {
  const s = aiStatus();
  res.status(200).json({ ai: s.openrouter || s.gemini, openrouter: s.openrouter, gemini: s.gemini, hosted: isHosted() });
}
