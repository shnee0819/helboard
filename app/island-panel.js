'use client';
// 섬 상세: 요약(판정·핵심 이유·이륙 마지노선·임무 전망) + 접는 섹션(판정 근거·최근 변화·병원 추천)
import { useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';

const DIR = { up: '상승 ↗', down: '하락 ↘', flat: '변화 적음' };
const LABEL_KO = { go: 'Go', caution: '주의', nogo: 'No-Go', unknown: '판단 불가' };
// 데모 "낮 12시로 이동"이면 관측 시각이 미래가 되어 나이가 음수 → 따로 표시
const ageText = (age) => (age === null || age === undefined ? '' : age < 0 ? ' · 실제 최신 관측값 (데모 시간 이동 중)' : ` · ${age}분 전 관측`);

export default function IslandPanel({ result, demo, onClose, freshNodes, freshAt }) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    setDetail(null);
    fetch(`/api/island/${result.id}`, { cache: 'no-store' }).then((r) => r.json()).then(setDetail).catch(() => {});
  }, [result.id]);

  const sun = result.factors.find((f) => f.key === 'sun');
  const hospitals = detail?.hospitals ?? result.hospitals;
  const [top, ...others] = hospitals;
  const factorCounts = result.factors.reduce((c, f) => ({ ...c, [f.status ?? 'unknown']: (c[f.status ?? 'unknown'] ?? 0) + 1 }), {});
  const m = result.mission;

  return (
    <>
      {/* 요약 */}
      <div className="summary">
        <div className="summary-head">
          <h2>{result.name}</h2>
          <button className="back" onClick={onClose}>← 섬 목록</button>
        </div>
        <div className="verdict">
          <span className={`badge ${result.status}`}>{result.label}</span>
          {demo && <span className="tag" style={{ color: '#7c3aed' }}>데모 값</span>}
        </div>
        {result.status === 'go' ? (
          <p className="reason">설정된 교육용 기준을 모두 충족합니다.</p>
        ) : (
          <>
            <p className="reason">{result.reasons[0]}</p>
            {result.reasons.length > 1 && <ul className="reasons">{result.reasons.slice(1).map((r) => <li key={r}>{r}</li>)}</ul>}
          </>
        )}

        {sun?.latestTakeoff && !sun.afterHours && (
          <div className={`gauge ${sun.slackMin < 0 ? 'over' : sun.slackMin < 30 ? 'tight' : ''}`}>
            <div className="clock">{sun.latestTakeoff}</div>
            <div className="g-label">이륙 마지노선 · 운항 종료 {sun.opsEnd} 전 귀환</div>
            <div className="g-slack">{sun.slackMin >= 0 ? `지금부터 ${sun.slackMin}분 남음` : `${-sun.slackMin}분 지남`}</div>
          </div>
        )}
        {sun?.afterHours && (
          <div className="gauge night">
            <div className="g-label">닥터헬기 운항 시간 아님 (일출 {sun.sunrise} ~ 운항 종료 {sun.opsEnd})</div>
            <div className="g-slack">119항공대(소방헬기) 연계 대상</div>
          </div>
        )}

        {m && !sun?.afterHours && (
          <div className={`mission ${m.change === 'worse' ? 'risk' : ''}`}>
            <b>{m.change === 'worse' ? '⚠ 출동 중 중단 위험' : '임무 구간 전망'}</b> — 임무 약 {m.minutes}분 동안 {m.where} 바람 최대 약 {m.reach} m/s,{' '}
            {m.change === 'worse' ? `${LABEL_KO[m.status]} 기준을 넘을 수 있습니다.` : '기준 안입니다.'}
            <div className="small" style={{ opacity: 0.85 }}>지금 {m.base} m/s + 실측 {m.bandHorizon}분 변동폭 ±{m.band}{m.estimated ? '(추정)' : ''} m/s</div>
          </div>
        )}
        {result.warning?.kind === '30min' && <div className="warnbox">⚠ <b>30분 전망:</b> {result.warning.text}</div>}
      </div>

      {/* 판정 근거 */}
      <details className="fold">
        <summary>
          판정 근거
          <span className="fold-hint">
            {['nogo', 'caution', 'go', 'unknown'].filter((s) => factorCounts[s]).map((s) => `${LABEL_KO[s]} ${factorCounts[s]}`).join(' / ')}
          </span>
        </summary>
        <div className="fold-body">
          {result.factors.map((f) => (
            <div
              className={`factor${f.station && freshNodes?.has(f.station.id) ? ' flash' : ''}`}
              key={`${f.key}-${f.station && freshNodes?.has(f.station.id) ? freshAt : 0}`}
            >
              <span className="fdot" style={{ background: `var(--${f.status ?? 'unknown'})` }} />
              <div>
                <div className="name">
                  {f.name}
                  {f.station?.label === '관측' && <span className="tag obs">관측 {f.station.km}km</span>}
                  {f.station?.label === '참고' && <span className="tag ref">참고 {f.station.km}km</span>}
                  {f.station?.state === 'late' && <span className="tag late">지연 {f.station.age}분</span>}
                </div>
                <div>{f.text}</div>
                {f.station && <div className="muted small">출처: {f.station.name}{ageText(f.station.age)}</div>}
                {f.substitute && (
                  <div className="subst">주 관측소 {f.substitute.from}({f.substitute.fromState === 'missing' ? '결측' : '지연'}) 대신 {f.station.name}({f.station.km}km) 사용</div>
                )}
                {f.key === 'wind' && f.rain !== null && f.rain !== undefined && <div className="muted small">1시간 강수 {f.rain} mm</div>}
                {f.key === 'route' && f.route?.length > 0 && (
                  <div className="muted small">
                    바람이 센 곳: {[...f.route].sort((a, b) => b.wind - a.wind).slice(0, 3).map((r) => `${r.name} ${r.wind}m/s (${r.source === 'aws' ? '지상' : '해상'}, ${r.alongKm}km 지점)`).join(', ')}
                  </div>
                )}
                {f.key === 'wind' && f.outlook && (
                  <div className="muted small">
                    {f.outlook.recent && <>최근 {f.outlook.recent.spanMin}분 풍속 {DIR[f.outlook.recent.dir]} ({f.outlook.recent.slopePer10 >= 0 ? '+' : ''}{f.outlook.recent.slopePer10} m/s/10분), </>}
                    30분 뒤 최대 약 {f.outlook.reach} m/s (실측 변동폭 ±{f.outlook.band}{f.outlook.bandFromData ? '' : ', 기본값'})
                  </div>
                )}
              </div>
            </div>
          ))}
          {result.notes.length > 0 && <p className="muted small" style={{ marginBottom: 0 }}>※ {result.notes.join(' / ')}</p>}
        </div>
      </details>

      {/* 최근 변화 */}
      <details className="fold">
        <summary>최근 변화<span className="fold-hint">바람 1시간 · 해상 3시간</span></summary>
        <div className="fold-body">
          {!detail ? <p className="muted">불러오는 중…</p> : (
            <>
              <Trend title={detail.trend.wind ? `지상 바람 · ${detail.trend.wind.name}` : null} points={detail.trend.wind?.points} keys={[['ws', '풍속', 'var(--link)'], ['gust', '순간최대', 'var(--nogo)']]} unit="m/s" ref1={10} ref2={15} />
              <Trend title={detail.trend.sea ? `해상 · ${detail.trend.sea.name}` : null} points={detail.trend.sea?.points} keys={[['ws', '해상풍', '#0e7490'], ['wave', '파고(m)', '#7c3aed']]} unit="" />
            </>
          )}
        </div>
      </details>

      {/* 이송 병원 추천 — 1순위는 항상 보임 */}
      <div className="section">
        <h2>이송 병원 추천</h2>
        {result.islandHospital && (
          <div className="banner-island">🏥 현장 1차 안정화 거점: <b>{result.islandHospital.name}</b> (섬 안, 응급실 {result.islandHospital.bedsText}) — 추천 순위에서는 제외합니다.</div>
        )}
        {top && <Hospital h={top} rank={1} />}
        {others.length > 0 && (
          <details>
            <summary className="muted small" style={{ cursor: 'pointer', margin: '6px 0' }}>다른 후보 {others.length}곳 보기</summary>
            {others.map((h, i) => <Hospital key={h.hpid} h={h} rank={i + 2} />)}
          </details>
        )}
        {sun?.flight && <p className="muted small" style={{ margin: '8px 0 0' }}>단순 계산: 기지 → {result.name} → {sun.flight.to} {sun.flight.km}km, 비행 {sun.flight.minutes}분 + 현장 {sun.flight.total - sun.flight.minutes}분</p>}
        <p className="muted small" style={{ margin: '4px 0 0' }}>점수 = 등급 + 병상 − 0.5 × (가장 가까운 후보보다 더 먼 거리 km). 교육용 설정값이며 실제 이송 결정 기준이 아닙니다.</p>
      </div>
    </>
  );
}

function Hospital({ h, rank }) {
  return (
    <div className={`hosp ${rank === 1 ? 'first' : ''}`}>
      <div className="top">
        <span><b>{rank}.</b> {h.name}{rank === 1 && <span className="best">최적 수용 병원</span>}</span>
        <span className="score">{h.score}점</span>
      </div>
      <div className="muted small">{h.level}, {h.km}km, 응급실 <b style={{ color: h.bedsText.includes('과밀') ? 'var(--nogo)' : undefined }}>{h.bedsText}</b>{h.bedsState === 'late' ? ` (${h.bedsAge}분 전)` : ''}</div>
      <div className="calc">
        등급 +{h.breakdown.tier} / 병상 {h.breakdown.beds >= 0 ? '+' : ''}{h.breakdown.beds} / 거리 {h.breakdown.dist === 0 ? '0' : h.breakdown.dist}
        {h.extraKm > 0 ? ` (가장 가까운 후보보다 +${h.extraKm}km)` : ' (가장 가까운 후보)'}
      </div>
    </div>
  );
}

function Trend({ title, points, keys, unit, ref1, ref2 }) {
  if (!title) return <p className="muted small">관측소 없음</p>;
  if (!points?.length) return <p className="muted small">{title}: 기록 없음</p>;
  const data = points.map((p) => ({ ...p, t: `${p.tm.slice(8, 10)}:${p.tm.slice(10, 12)}` }));
  return (
    <div style={{ marginBottom: 8 }}>
      <div className="muted small">{title}</div>
      <div className="spark">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: -24 }}>
            <XAxis dataKey="t" fontSize={10} interval="preserveStartEnd" />
            <YAxis fontSize={10} />
            <Tooltip formatter={(v, n) => [`${v}${unit ? ' ' + unit : ''}`, n]} />
            {ref1 && <ReferenceLine y={ref1} stroke="var(--caution)" strokeDasharray="3 3" />}
            {ref2 && <ReferenceLine y={ref2} stroke="var(--nogo)" strokeDasharray="3 3" />}
            {keys.map(([k, name, color]) => <Line key={k} dataKey={k} name={name} stroke={color} dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
