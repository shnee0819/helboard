// 섬 상세: 판정 + 사용한 관측소의 최근 1시간 변화 + 추천 병원 5곳
import { buildSnapshot, islands, series } from '@/lib/snapshot.mjs';
import { judgeIsland, recommendHospitals } from '@/lib/judge.mjs';
import { cached } from '@/lib/cache.mjs';

export const dynamic = 'force-dynamic';

export async function GET(_req, { params }) {
  const { id } = await params;
  const island = islands.find((i) => i.id === id);
  if (!island) return Response.json({ error: '없는 섬' }, { status: 404 });
  try {
    const body = cached(`island:${id}`, 30_000, () => {
      const snapshot = buildSnapshot();
      const result = judgeIsland(island, snapshot);
      const wind = result.factors.find((f) => f.key === 'wind');
      const sea = result.factors.find((f) => f.key === 'sea');
      const node = (fid) => snapshot.nodes.find((n) => n.id === fid);
      const trend = {
        wind: wind?.station ? { name: wind.station.name, points: series('aws', node(wind.station.id).stn, 1) } : null,
        sea: sea?.station ? { name: sea.station.name, points: series('sea', node(sea.station.id).stn, 3) } : null,
      };
      return { island, result, trend, hospitals: recommendHospitals(island, snapshot).slice(0, 5) };
    });
    return Response.json(body);
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
