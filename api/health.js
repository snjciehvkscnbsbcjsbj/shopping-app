// GET /api/health — 서버리스 함수 동작 및 환경변수 설정 여부 확인용.
// 키 값 자체는 절대 응답에 포함하지 않고, 설정 여부(true/false)만 돌려줍니다.
export default function handler(req, res) {
  const keys = ['OPENROUTER_API_KEY', 'FAL_KEY', 'NAVER_CLIENT_ID', 'NAVER_CLIENT_SECRET'];
  const env = Object.fromEntries(keys.map((k) => [k, Boolean(process.env[k])]));
  res.status(200).json({ ok: true, env });
}
