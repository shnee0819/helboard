/** @type {import('next').NextConfig} */
const nextConfig = {
  // better-sqlite3 는 네이티브 모듈이라 번들하지 않고 Node 에서 그대로 불러온다
  serverExternalPackages: ['better-sqlite3'],
};

export default nextConfig;
