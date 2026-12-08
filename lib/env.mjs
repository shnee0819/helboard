// .env.local 의 인증키를 process.env 로 읽어 온다 (Next.js 와 같은 방식)
import nextEnv from '@next/env';

nextEnv.loadEnvConfig(process.cwd());

export function need(name) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} 가 .env.local 에 없습니다`);
  return v;
}
