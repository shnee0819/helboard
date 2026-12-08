// 분석 화면 데이터 (5분 캐시) — 과거 시점 판정 재계산, 섬별 비교, 병상 추이, 수집 성공률·지연
import { buildAnalysis } from '@/lib/analysis.mjs';
import { cached } from '@/lib/cache.mjs';

export const dynamic = 'force-dynamic';

export function GET() {
  try {
    return Response.json(cached('analysis', 300_000, () => buildAnalysis(48)));
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
