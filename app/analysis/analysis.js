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
  if (err) return <div className="loading">분석 데이터를 불러오지 못했습니다: {err}</div>;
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
        24시간 돌아가는 수집기가 10분마다 쌓은 실측 데이터로 계산했습니다. 첫 관측 {fmt(a.firstObs)} 이후 {a.hoursCovered}개 시점(1시간 간격)이며, 데이터가 쌓일수록 그래프가 길어집니다.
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
        <p className="muted small">섬 15곳을 1시간마다 다시 판정한 결과입니다. 아래 그래프는 제한 원인을 기상과 운항 시간(일몰)으로 나눠 보여 줍니다. 운항 시간 제한은 정해진 규칙(귀환 예정 시각 vs 운항 종료 시각)에서 나오는 값입니다.</p>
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
        <p className="muted small">응급실 일반 가용병상(hvec). 0 아래(빨간 영역)는 정원보다 환자가 많은 과밀 상태입니다.</p>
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

      {a.backtest && <Backtest b={a.backtest} />}

      <div className="panel">
        <h2>수집 지연 (관측 시각 → 받은 시각)</h2>
        <p className="muted small">최근 24시간 기준입니다. 이 값을 보고 "지연·결측" 기준을 정합니다. 해양 관측은 원래 늦게 올라오는 자료이므로 기준을 더 넉넉하게 잡았습니다.</p>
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

// 30분 예측 검증 (백테스트)
function Backtest({ b }) {
  const w = b.warn;
  const happened = w.tp + w.fn;
  const warned = w.tp + w.fp;
  return (
    <div className="panel">
      <h2>30분 악화 경고 검증</h2>
      <p className="muted small">
        쌓인 지상 바람 기록으로 "그 시점에 경고했다면 실제로 기준을 넘었는가"를 되짚어 보았습니다. 바람 = 풍속·순간최대 중 큰 값, 기준 = 주의 10 m/s · No-Go 15 m/s.
      </p>
      <h3 style={{ fontSize: 14, margin: '10px 0 4px' }}>① 30분 뒤 바람 맞히기 — 평균 오차 (작을수록 정확)</h3>
      <table className="t">
        <thead><tr><th>방법</th><th>평균 오차</th><th>표본</th></tr></thead>
        <tbody>
          <tr><td>최근 60분 직선 추세를 연장</td><td>{b.maeTrend ?? '-'} m/s</td><td>{b.n}</td></tr>
          <tr><td><b>지금 값이 그대로 유지된다고 가정 (기준선)</b></td><td><b>{b.maePersist ?? '-'} m/s</b></td><td>{b.n}</td></tr>
        </tbody>
      </table>
      <p className="muted small">
        {b.maeTrend !== null && b.maePersist !== null && b.maeTrend > b.maePersist
          ? '→ 직선 추세 연장이 기준선보다 부정확했습니다. 바람은 오르내림이 커서 30분 안에 되돌아오는 경우가 많기 때문입니다. 따라서 예측값은 화면에 표시하지 않습니다.'
          : '→ 데이터가 더 쌓이면 결과가 달라질 수 있어 계속 검증합니다.'}
      </p>
      <h3 style={{ fontSize: 14, margin: '10px 0 4px' }}>② 채택한 경고 규칙: 지금 바람 + 실측 30분 변동폭({b.band} m/s, 90%)이 다음 기준을 넘으면 경고</h3>
      <div className="cards" style={{ margin: '6px 0' }}>
        <div className="card"><div className="k">실제로 기준을 넘은 경우</div><div className="v">{happened}회</div></div>
        <div className="card"><div className="k">그중 미리 경고 (놓치지 않은 비율)</div><div className="v">{happened ? Math.round((100 * w.tp) / happened) : '-'}%</div><div className="muted small">{w.tp}/{happened}회</div></div>
        <div className="card"><div className="k">경고 중 실제로 넘은 비율</div><div className="v">{warned ? Math.round((100 * w.tp) / warned) : '-'}%</div><div className="muted small">헛경고 {w.fp}회</div></div>
        <div className="card"><div className="k">변동폭 계산 표본</div><div className="v">{b.bandN}</div><div className="muted small">30분 간격 관측 쌍</div></div>
      </div>
      {b.horizons?.length > 0 && (
        <>
          <h3 style={{ fontSize: 14, margin: '10px 0 4px' }}>③ 임무 시간 길이별 (출동 중 중단 위험 경고)</h3>
          <p className="muted small" style={{ margin: '0 0 6px' }}>섬마다 임무 시간(비행+현장)이 32~114분으로 다르므로, 그 시간 동안의 실측 변동폭으로 경고합니다. 시간이 길수록 바람이 더 크게 변할 수 있습니다.</p>
          <table className="t">
            <thead><tr><th>임무 시간</th><th>실측 변동폭 (90%)</th><th>실제로 기준 넘음</th><th>미리 경고 (놓치지 않은 비율)</th><th>헛경고</th><th>표본</th></tr></thead>
            <tbody>
              {b.horizons.map((h) => (
                <tr key={h.horizon}>
                  <td>{h.horizon}분</td>
                  <td>{h.band === null ? '표본 부족' : `±${h.band} m/s`}</td>
                  <td>{h.band === null ? '-' : `${h.tp + h.fn}회`}</td>
                  <td>{h.band === null || h.tp + h.fn === 0 ? '-' : `${Math.round((100 * h.tp) / (h.tp + h.fn))}% (${h.tp}/${h.tp + h.fn})`}</td>
                  <td>{h.band === null ? '-' : `${h.fp}회`}</td>
                  <td>{h.n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="muted small" style={{ marginBottom: 0 }}>
        응급 이송에서는 악화를 놓치는 것이 더 위험하다고 보고 "놓치지 않기"를 우선했습니다. 대신 헛경고가 많을 수 있어, 화면에는 판정과 분리된 "전망"으로만 표시합니다. 변동폭은 같은 기간 데이터로 계산하므로 실제보다 좋게 나올 수 있습니다(표본 내 검증). 데이터가 쌓일수록 다시 계산됩니다.
      </p>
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
