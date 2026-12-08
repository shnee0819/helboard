// 서버 메모리 캐시 (시드니 서버 왕복을 줄이고 DB 조회를 아낀다)
const store = new Map();

export function cached(key, ttlMs, make) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = make();
  store.set(key, { at: Date.now(), value });
  return value;
}
