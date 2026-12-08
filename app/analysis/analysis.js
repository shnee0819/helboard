'use client';
// 분석 화면: 수집 신뢰도 카드 · 섬×시간 판정 히트맵 · 시간대별 판정 분포(원인 분리) · 바람 시계열과 변동폭 · 섬별 비교 · 권역센터 병상 추이 · 예측 검증 · 수집 지연
import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, LineChart, Line, ReferenceArea, ReferenceLine, CartesianGrid,
  ComposedChart, Area, LabelList,
} from 'recharts';
import { CONFIG } from '@/lib/judge.mjs';
const W_CAUTION = CONFIG.wind.caution;
const W_NOGO = CONFIG.wind.nogo;

// 새 그래프 색 (dataviz 검사 도구로 라이트·다크 각각 색약 구분·대비 통과 확인)
// s1 = 계열 1(파랑), adopt = 채택한 방식(주황). 상태색(주의·No-Go)은 기준선처럼 상태를 뜻할 때만 쓴다.
const PAL = {
  light: { s1: '#257de0', adopt: '#e8590c', grid: '#d8e0e8', text: '#5a6b7d', caution: '#d99a00', nogo: '#d63838' },
  dark: { s1: '#338ced', adopt: '#e76624', grid: '#24384e', text: '#93a4b6', caution: '#f2c230', nogo: '#ff5f5f' },
};
// 지금 테마(라이트/다크)를 따라가기 — SVG 그래프 색은 CSS 변수 대신 색값으로 넣어야 해서 테마를 직접 읽는다
function useTheme() {
  const [t, setT] = useState('light');
  useEffect(() => {
    const read = () => setT(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return PAL[t];
}

const SRC = { aws: '지상 AWS', sea: '해양 관측', metar: '공항 METAR', beds: '응급실 병상', sun: '일출·일몰' };
const C = { go: '#1f9d55', caution: '#e0a100', nogo: '#d93a3a', unknown: '#8a94a3' };
const LINE = ['#2563eb', '#d93a3a', '#7c3aed'];

export default function Analysis() {
  const pal = useTheme();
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

      {a.grid && <VerdictGrid grid={a.grid} timeline={a.timeline} />}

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

      {a.wind?.islands?.length > 0 && <WindChart wind={a.wind} horizons={a.backtest?.horizons ?? []} pal={pal} />}

      <div className="panel">
        <h2>섬별 비교</h2>
        <p className="muted small">바람 기준 초과 = 지상 바람이 주의 이상이었던 시점 비율. 관측 커버리지 = 10km 안의 지상 관측소가 정상 수신된 시점 비율.</p>
        <div className="table-scroll">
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

      {a.backtest && <Backtest b={a.backtest} pal={pal} />}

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
function Backtest({ b, pal }) {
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
      {b.errHist?.length > 0 && (
        <>
          <p className="muted small" style={{ margin: '8px 0 2px' }}>
            같은 {b.n}개 시점에서 두 방식의 오차(|예측 − 실제|)가 어느 구간에 몰렸는지 셌습니다. 왼쪽(작은 오차)에 많을수록, 오른쪽(큰 오차)에 적을수록 좋습니다.
          </p>
          <div className="chart" style={{ height: 260 }}>
            <ResponsiveContainer>
              <BarChart data={b.errHist} margin={{ top: 18, right: 10, left: -10, bottom: 0 }} barGap={2}>
                <CartesianGrid stroke={pal.grid} vertical={false} />
                <XAxis dataKey="bin" fontSize={11} tick={{ fill: pal.text }} label={{ value: '오차 구간 (m/s)', position: 'insideBottomRight', offset: -2, fill: pal.text, fontSize: 11 }} height={36} />
                <YAxis allowDecimals={false} fontSize={11} tick={{ fill: pal.text }} />
                <Tooltip formatter={(v, n) => [`${v}회`, n]} />
                <Legend />
                <Bar dataKey="persist" name="지금 값 유지 (채택)" fill={pal.adopt} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="trend" name="최근 60분 추세 연장" fill={pal.s1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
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
          <div className="chart" style={{ height: 200 }}>
            <ResponsiveContainer>
              <LineChart data={b.horizons.filter((h) => h.band !== null)} margin={{ top: 22, right: 24, left: -10, bottom: 0 }}>
                <CartesianGrid stroke={pal.grid} vertical={false} />
                <XAxis dataKey="horizon" fontSize={11} tick={{ fill: pal.text }} tickFormatter={(v) => `${v}분`} padding={{ left: 40, right: 40 }} />
                <YAxis fontSize={11} tick={{ fill: pal.text }} allowDecimals={false} domain={[0, (max) => Math.ceil(max + 0.5)]} />
                <Tooltip formatter={(v) => [`±${v} m/s`, '실측 변동폭 (90%)']} labelFormatter={(v) => `임무 시간 ${v}분`} />
                <Line dataKey="band" name="실측 변동폭 (90%)" stroke={pal.s1} strokeWidth={2} dot={{ r: 4 }} isAnimationActive={false}>
                  <LabelList dataKey="band" position="top" formatter={(v) => `±${v}`} fill={pal.text} fontSize={11} />
                </Line>
              </LineChart>
            </ResponsiveContainer>
          </div>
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

// A. 섬 × 시간 판정 히트맵 — 칸 색은 상태색(Go·주의·No-Go·판단 불가), 운항 시간 제한은 빈 칸처럼 옅게 (위험이 아니라 "해당 없음")
const CELL = {
  go: { label: 'Go', cls: 'c-go' },
  caution: { label: '주의', cls: 'c-caution' },
  nogo: { label: 'No-Go (기상)', cls: 'c-nogo' },
  sun: { label: '운항 시간 제한', cls: 'c-sun' },
  unknown: { label: '판단 불가', cls: 'c-unknown' },
};
function VerdictGrid({ grid, timeline }) {
  const groups = [...new Set(grid.map((g) => g.group))];
  const counts = Object.fromEntries(Object.keys(CELL).map((k) => [k, grid.reduce((s, g) => s + g.cells.filter((c) => c === k).length, 0)]));
  const hourOf = (t) => t.slice(8, 10);
  return (
    <div className="panel">
      <h2>섬 × 시간 판정 히트맵</h2>
      <p className="muted small">섬 15곳을 1시간마다 다시 판정한 결과를 한 장에 펼쳤습니다. 가로는 시간, 세로는 섬입니다. 옅은 칸은 날씨와 상관없이 닥터헬기 운항 시간 밖이었던 시점입니다. 칸에 마우스를 올리면 섬·시각·판정이 보입니다.</p>
      <div className="vg-legend">
        {Object.entries(CELL).map(([k, v]) => (
          <span key={k}><i className={`vg-swatch ${v.cls}`} />{v.label} <b>{counts[k]}</b></span>
        ))}
      </div>
      <div className="vg-scroll">
        <div className="vg" style={{ gridTemplateColumns: `76px repeat(${timeline.length}, minmax(10px, 1fr))` }} role="table" aria-label="섬별 시간대 판정">
          <div className="vg-corner" />
          {timeline.map((p, i) => (
            <div key={p.t} className="vg-hour">{i === 0 || hourOf(p.t) === '00' ? `${p.t.slice(6, 8)}일` : Number(hourOf(p.t)) % 6 === 0 ? `${hourOf(p.t)}시` : ''}</div>
          ))}
          {groups.map((grp) => (
            <Fragment key={grp}>
              <div className="vg-group" style={{ gridColumn: `1 / span ${timeline.length + 1}` }}>{grp}</div>
              {grid.filter((g) => g.group === grp).map((g) => (
                <Fragment key={g.id}>
                  <div className="vg-name">{g.name}</div>
                  {g.cells.map((c, i) => (
                    <div key={i} className={`vg-cell ${CELL[c]?.cls ?? 'c-unknown'}`} title={`${g.name} · ${timeline[i]?.label} · ${CELL[c]?.label ?? c}`} aria-label={`${g.name} ${timeline[i]?.label} ${CELL[c]?.label ?? c}`} role="cell" />
                  ))}
                </Fragment>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>같은 결과를 숫자로 보려면 아래 "시간대별 판정 분포"와 "섬별 비교" 표를 보시면 됩니다.</p>
    </div>
  );
}

// B. 바람 시계열 + 기준선 + 변동폭 띠 — 섬을 고르면 그 섬 판정에 쓴 지상 AWS 실측을 보여 준다
function WindChart({ wind, horizons, pal }) {
  const [id, setId] = useState(wind.islands[0].id);
  const usable = horizons.filter((h) => h.band !== null);
  const [hz, setHz] = useState(usable[0]?.horizon ?? 30);
  const isl = wind.islands.find((i) => i.id === id) ?? wind.islands[0];
  const band = usable.find((h) => h.horizon === hz)?.band ?? 0;
  const rows = useMemo(() => (wind.series[isl.station] ?? []).map(([tm, ws, gust]) => {
    const v = Math.max(ws ?? 0, gust ?? 0);
    return { tm, label: `${tm.slice(6, 8)}일 ${tm.slice(8, 10)}:${tm.slice(10, 12)}`, ws, gust, v, range: [v, Math.round((v + band) * 10) / 10] };
  }), [wind, isl.station, band]);
  const top = Math.max(W_NOGO + 2, ...rows.map((r) => r.range[1])) + 1;
  // 경고 규칙(분석 검증과 같은 식): "지금 + 변동폭"의 단계가 지금 단계보다 높으면 경고
  const lv = (v) => (v >= W_NOGO ? 2 : v >= W_CAUTION ? 1 : 0);
  const warnings = rows.filter((r) => lv(r.range[1]) > lv(r.v)).length;
  return (
    <div className="panel">
      <h2>바람 시계열과 변동폭</h2>
      <p className="muted small">섬 판정에 쓴 지상 관측소의 실측 바람(풍속·순간최대 중 큰 값)입니다. 위쪽 띠는 "지금 값 + 실측 변동폭(90%)"으로, 띠 끝이 기준선을 넘으면 그 시점에 임무 구간 악화 경고가 나갑니다.</p>
      <div className="wc-filters">
        <label>섬
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {wind.islands.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.group})</option>)}
          </select>
        </label>
        <div className="wc-chips" role="group" aria-label="변동폭 기간">
          {usable.map((h) => (
            <button key={h.horizon} type="button" className={`region-chip${hz === h.horizon ? ' on' : ''}`} aria-pressed={hz === h.horizon} onClick={() => setHz(h.horizon)}>{h.horizon}분 ±{h.band}</button>
          ))}
        </div>
      </div>
      <p className="wc-meta">관측소 <b>{isl.stationName}</b> (섬에서 {isl.km}km) · 표본 {rows.length}개 · {hz}분 변동폭 ±{band} m/s · 악화 경고가 나갔을 시점 {warnings}번</p>
      <div className="chart" style={{ height: 320 }}>
        {rows.length ? (
          <ResponsiveContainer>
            <ComposedChart data={rows} margin={{ top: 14, right: 64, left: -10, bottom: 0 }}>
              <CartesianGrid stroke={pal.grid} vertical={false} />
              <XAxis dataKey="label" fontSize={11} tick={{ fill: pal.text }} interval="preserveStartEnd" minTickGap={40} />
              <YAxis domain={[0, Math.ceil(top)]} fontSize={11} tick={{ fill: pal.text }} unit="" allowDecimals={false} />
              <Tooltip formatter={(v, n) => (Array.isArray(v) ? [`${v[0]} ~ ${v[1]} m/s`, n] : [`${v} m/s`, n])} />
              <Legend />
              <Area dataKey="range" name={`${hz}분 변동폭 띠`} stroke="none" fill={pal.s1} fillOpacity={0.18} isAnimationActive={false} />
              <Line dataKey="v" name="바람 (판정값)" stroke={pal.s1} strokeWidth={2} dot={false} isAnimationActive={false} />
              <ReferenceLine y={W_CAUTION} stroke={pal.caution} strokeDasharray="5 4" label={{ value: `주의 ${W_CAUTION}`, position: 'right', fill: pal.text, fontSize: 11 }} />
              <ReferenceLine y={W_NOGO} stroke={pal.nogo} strokeDasharray="5 4" label={{ value: `No-Go ${W_NOGO}`, position: 'right', fill: pal.text, fontSize: 11 }} />
            </ComposedChart>
          </ResponsiveContainer>
        ) : <div className="loading">이 관측소의 기록이 아직 없습니다.</div>}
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
