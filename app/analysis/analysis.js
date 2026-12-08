'use client';
// 분석 화면: 수집 신뢰도 카드 · 시간대별 판정 분포(원인 분리) · 섬별 비교 · 권역센터 병상 추이 · 수집 지연
import { useEffect, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, LineChart, Line, ReferenceArea, ReferenceLine, CartesianGrid,
} from 'recharts';

const SRC = { aws: '지상 AWS', sea: '해양 관측', metar: '공항 METAR', beds: '응급실 병상', sun: '일출·일몰' };
const C = { go: '#1f9d55', caution: '#e0a100', nogo: '#d93a3a', unknown: '#8a94a3' };
const LINE = ['#2563eb', '#d93a3a', '#7c3aed'];

export default function Analysis() {
  const [a, setA] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    fetch('/api/analysis', { cache: 'no-store' }).then((r) => r.json()).then((d) => (d.error ? setErr(d.error) : setA(d))).catch((e) => setErr(e.message));
  }, []);
  if (err) return <div className="loading">분석 데이터를 불러오지 못했어요: {err}</div>;
  if (!a) return <div className="loading">쌓인 데이터를 분석하는 중…</div>;

  const totalReq = a.stats.reduce((s, x) => s + (x.requests ?? 0), 0);
  const totalFail = a.stats.reduce((s, x) => s + (x.failed ?? 0), 0);
  const okPct = totalReq ? Math.round((1000 * (totalReq - totalFail)) / totalReq) / 10 : null;

  // 병상 추이: 시각별로 병원 3곳 값을 한 줄에
  const bedRows = {};
  a.bedsTrend.forEach((h, idx) => h.points.forEach((p) => { (bedRows[p.t] ??= { t: p.t })[`h${idx}`] = p.er; }));
  const beds = Object.values(bedRows).sort((x, y) => x.t.localeCompare(y.t)).map((r) => ({ ...r, label: `${r.t.slice(6, 8)}일 ${r.t.slice(8, 10)}:${r.t.slice(10, 12)}` }));
  const minBed = Math.min(0, ...beds.flatMap((r) => [r.h0, r.h1, r.h2].filter((v) => v !== undefined && v !== null)));

  return (
    <div className="page">
      <h1>분석</h1>
      <p className="muted">
        24시간 돌아가는 수집기가 10분마다 쌓은 실측 데이터로 계산했어요. 첫 관측 {fmt(a.firstObs)} 이후 {a.hoursCovered}개 시점(1시간 간격). 데이터가 쌓일수록 그래프가 길어집니다.
      </p>

      <div className="cards">
        <div className="card"><div className="k">최근 24시간 API 요청</div><div className="v">{totalReq.toLocaleString()}</div></div>
        <div className="card"><div className="k">요청 성공률</div><div className="v">{okPct ?? '-'}%</div></div>
        {a.stats.map((s) => (
          <div className="card" key={s.source}>
            <div className="k">{SRC[s.source] ?? s.source} 수집 성공</div>
            <div className="v">{s.runs ? Math.round((100 * s.ok_runs) / s.runs) : '-'}%</div>
            <div className="muted small">{s.ok_runs}/{s.runs}회 · 평균 {(s.avg_ms / 1000).toFixed(1)}초</div>
          </div>
        ))}
      </div>

      <div className="panel">
        <h2>시간대별 판정 분포</h2>
        <p className="muted small">섬 15곳을 1시간마다 다시 판정한 결과. 아래 그래프는 제한 원인을 기상과 일몰로 나눠 보여 줘요. 일몰 제한은 우리가 정한 교육용 규칙(귀환 예정 시각 vs 일몰·시민박명)에서 나온 값이에요.</p>
        <div className="chart">
          <ResponsiveContainer>
            <BarChart data={a.timeline} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" fontSize={11} interval="preserveStartEnd" />
              <YAxis allowDecimals={false} domain={[0, 15]} fontSize={11} />
              <Tooltip />
              <Legend />
              <Bar dataKey="go" name="Go" stackId="s" fill={C.go} />
              <Bar dataKey="caution" name="주의" stackId="s" fill={C.caution} />
              <Bar dataKey="nogo" name="No-Go" stackId="s" fill={C.nogo} />
              <Bar dataKey="unknown" name="판단 불가" stackId="s" fill={C.unknown} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="chart" style={{ height: 180 }}>
          <ResponsiveContainer>
            <BarChart data={a.timeline} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <XAxis dataKey="label" fontSize={11} interval="preserveStartEnd" />
              <YAxis allowDecimals={false} fontSize={11} />
              <Tooltip />
              <Legend />
              <Bar dataKey="weather" name="기상 원인" stackId="c" fill="#2563eb" />
              <Bar dataKey="sun" name="일몰 원인" stackId="c" fill="#13233a" />
              <Bar dataKey="both" name="둘 다" stackId="c" fill="#7c3aed" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="panel">
        <h2>섬별 비교</h2>
        <p className="muted small">바람 기준 초과 = 지상 바람이 주의 이상이었던 시점 비율. 관측 커버리지 = 10km 안의 지상 관측소가 정상 수신된 시점 비율.</p>
        <table className="t">
          <thead><tr><th>섬</th><th>권역</th><th>바람 기준 초과</th><th>기상 원인 No-Go</th><th>관측 커버리지</th><th>판단 불가</th></tr></thead>
          <tbody>
            {a.islands.map((i) => (
              <tr key={i.id}>
                <td>{i.name}{i.bridge && <span className="tag">다리</span>}</td>
                <td className="muted">{i.group}</td>
                <td><Pct v={i.windExceedPct} color="#e0a100" /></td>
                <td><Pct v={i.weatherNogoPct} color="#d93a3a" /></td>
                <td><Pct v={i.coveragePct} color="#1f9d55" /></td>
                <td><Pct v={i.unknownPct} color="#8a94a3" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel">
        <h2>권역응급의료센터 병상 추이</h2>
        <p className="muted small">응급실 일반 가용병상(hvec). 0 아래(빨간 영역)는 정원보다 환자가 많은 과밀 상태예요.</p>
        <div className="chart">
          <ResponsiveContainer>
            <LineChart data={beds} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" fontSize={11} interval="preserveStartEnd" />
              <YAxis allowDecimals={false} fontSize={11} domain={[Math.min(minBed - 1, -1), 'auto']} />
              <ReferenceArea y1={Math.min(minBed - 1, -1)} y2={0} fill="#d93a3a" fillOpacity={0.12} />
              <ReferenceLine y={0} stroke="#d93a3a" />
              <Tooltip />
              <Legend />
              {a.bedsTrend.map((h, idx) => (
                <Line key={h.hpid} dataKey={`h${idx}`} name={short(h.name)} stroke={LINE[idx]} dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="panel">
        <h2>수집 지연 (관측 시각 → 받은 시각)</h2>
        <p className="muted small">최근 24시간. 이 값을 보고 "지연·결측" 기준을 정해요. 해양 관측은 원래 늦게 올라오는 자료라 기준을 더 넉넉하게 잡았어요.</p>
        <table className="t">
          <thead><tr><th>출처</th><th>표본</th><th>중앙값</th><th>90%</th><th>현재 기준 (지연 / 결측)</th></tr></thead>
          <tbody>
            {a.lag.map((l) => (
              <tr key={l.source}><td>{SRC[l.source] ?? l.source}</td><td>{l.n}</td><td>{l.median}분</td><td>{l.p90}분</td><td>{l.stale ? `${l.stale[0]}분 / ${l.stale[1]}분` : '-'}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Pct({ v, color }) {
  if (v === null || v === undefined) return <span className="muted">-</span>;
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <div className="bar" style={{ flex: 1 }}><span style={{ width: `${v}%`, background: color }} /></div>
      <span style={{ width: 36, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{v}%</span>
    </div>
  );
}
const fmt = (tm) => (tm ? `${tm.slice(4, 6)}/${tm.slice(6, 8)} ${tm.slice(8, 10)}:${tm.slice(10, 12)}` : '-');
const short = (n) => n.replace(/^(의료법인\s*\S+\s*|가톨릭대학교\s*)/, '').replace('인하대학교의과대학부속병원', '인하대병원');
