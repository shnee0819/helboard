// 첫 화면용 통합 데이터: 현재 상태 묶음 + 섬 판정 + 노드 상태 + 수집 성공률 (30초 캐시)
import { buildSnapshot, collectStats, islands, handover } from '@/lib/snapshot.mjs';
import { judgeAll, nodeHealth, BASE, CONFIG } from '@/lib/judge.mjs';
import { cached } from '@/lib/cache.mjs';

export const dynamic = 'force-dynamic';

export function GET() {
  try {
    const body = cached('dashboard', 30_000, () => {
      const snapshot = buildSnapshot();
      return {
        generatedAt: snapshot.now,
        snapshot,
        islands,
        results: judgeAll(islands, snapshot),
        health: nodeHealth(snapshot),
        stats: collectStats(),
        handover: handover.map(({ name, gu, lat, lon, island }) => ({ name, gu, lat, lon, island })),
        base: BASE,
        config: CONFIG,
      };
    });
    return Response.json(body);
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
