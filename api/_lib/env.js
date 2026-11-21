// 서버리스 함수 전용 환경변수 헬퍼. (`_`로 시작하는 폴더는 Vercel이 라우트로 만들지 않음)
export function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`환경변수 ${name}가 설정되지 않았습니다. .env(로컬) 또는 Vercel 프로젝트 설정을 확인하세요.`);
  }
  return value;
}
