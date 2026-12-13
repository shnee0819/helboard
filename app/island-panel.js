'use client';
// 섬 상세: 요약(판정·핵심 이유·참고 시각·임무 전망·공개 인계점·참고 병원·요약 복사) + 접는 섹션(판정 근거·최근 변화)
// 판정 문장은 displayText() 로 표시 (lib/judge.mjs 원본은 그대로). 복사 텍스트도 같은 함수를 쓴다.
import { useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { displayText, TERMS } from './terms.mjs';
import { buildSummary, missionVerdict } from './summary-text.mjs';
import { CONFIG } from '@/lib/judge.mjs';

const DIR = { up: '상승 ↗', down: '하락 ↘', flat: '변화 적음' };
const LABEL_KO = { go: 'Go', caution: '주의', nogo: 'No-Go', unknown: '판단 불가' };
// 데모 "낮 12시로 이동"이면 관측 시각이 미래가 되어 나이가 음수 → 따로 표시
const ageText = (age) => (age === null || age === undefined ? '' : age < 0 ? ' · 실제 최신 관측값 (데모 시간 이동 중)' : ` · ${age}분 전 관측`);

export default function IslandPanel({ result, island, demo, checkedAt, handovers = [], highlight, onHandover, picked, onHospital, onClose, freshNodes, freshAt }) {
  const [detail, setDetail] = useState(null);
  const [copy, setCopy] = useState(null); // null | 'ok' | { failed: text }
  useEffect(() => {
    setDetail(null);
    setCopy(null);
    fetch(`/api/island/${result.id}`, { cache: 'no-store' }).then((r) => r.json()).then(setDetail).catch(() => {});
  }, [result.id]);

  const sun = result.factors.find((f) => f.key === 'sun');
  // 데모 모드에서는 서버 상세(실제 값)를 섞지 않고 화면에서 계산한 결과만 사용
  const hospitals = (!demo && detail?.hospitals) || result.hospitals;
  const [top, ...others] = hospitals;

  const doCopy = async () => {
    const text = buildSummary({ result, island, hospitals, handovers, checkedAt, demo });
    // 1) 클립보드 API (HTTPS·localhost 에서만 동작) → 2) HTTP 주소용 예비 방식 → 3) 실패하면 직접 복사 상자
    let ok = false;
    try {
      if (window.isSecureContext && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {}
    if (!ok) ok = legacyCopy(text);
    if (ok) {
      setCopy('ok');
      setTimeout(() => setCopy((c) => (c === 'ok' ? null : c)), 2500);
    } else {
      setCopy({ failed: text });
    }
  };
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
          <span className="sim-tag">{TERMS.sim}</span>
          {demo && <span className="tag" style={{ color: '#7c3aed' }}>데모 값</span>}
        </div>
        {result.status === 'go' ? (
          <p className="reason">설정된 교육용 기준을 모두 충족합니다.</p>
        ) : (
          <>
            <p className="reason">{displayText(result.reasons[0])}</p>
            {result.reasons.length > 1 && <ul className="reasons">{result.reasons.slice(1).map((r) => <li key={r}>{displayText(r)}</li>)}</ul>}
          </>
        )}

        {sun?.latestTakeoff && !sun.afterHours && (
          <div className={`gauge ${sun.slackMin < 0 ? 'over' : sun.slackMin < 30 ? 'tight' : ''}`}>
            <div className="clock">{sun.latestTakeoff}</div>
            <div className="g-label">{TERMS.refTime} · 운항 종료 {sun.opsEnd} 전 귀환 기준</div>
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
            {missionVerdict(m, true)}
            <div className="small" style={{ opacity: 0.85 }}>지금 {m.base} m/s + 실측 {m.bandHorizon}분 변동폭 ±{m.band}{m.estimated ? '(추정)' : ''} m/s</div>
          </div>
        )}
        {result.warning?.kind === '30min' && <div className="warnbox">⚠ <b>30분 전망:</b> {displayText(result.warning.text)}</div>}

        {/* 공개 인계점 데이터 (섬과 매핑된 등록 지점) */}
        <div className="handover-box">
          {handovers.length === 0 ? (
            <div><b>{TERMS.handover}</b> · {TERMS.noHandover}</div>
          ) : (
            <>
              <div><b>{TERMS.handover}</b> · 등록 {handovers.length}곳</div>
              <ul className="handover-list">
                {handovers.map((h) => (
                  <li key={h.name}>
                    <button className={`handover-item${highlight?.name === h.name ? ' on' : ''}`} onClick={() => onHandover?.(highlight?.name === h.name ? null : h)} title="지도에서 위치 강조">
                      ◆ {h.name}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="small muted">{TERMS.handoverNote}</div>
        </div>

        {/* 섬 안 의료기관 + 병상·거리 기준 참고 병원 (1순위) */}
        {result.islandHospital && (
          <div className="banner-island">🏥 섬 안 의료기관(현장 1차 안정화 거점): <b>{result.islandHospital.name}</b>, 응급실 {result.islandHospital.bedsText} — 참고 순위에서는 제외합니다.</div>
        )}
        {top && <Hospital h={top} rank={1} compact />}

        {/* 상황 요약 복사 */}
        <div className="copy-row">
          <button className="copy-btn" onClick={doCopy}>{copy === 'ok' ? '✓ 복사됨' : '상황 요약 복사'}</button>
          <span className="small muted">관계 기관 공유·기록용 텍스트 (개인정보 미포함)</span>
        </div>
        {copy?.failed && (
          <div className="copy-fail" role="alert">
            <div className="small">복사하지 못했습니다(브라우저 클립보드 권한). 아래 내용을 직접 선택해 복사해 주십시오.</div>
            <textarea readOnly value={copy.failed} rows={8} onFocus={(e) => e.currentTarget.select()} />
          </div>
        )}
      </div>

      {/* 판정 근거 — Go 가 아니면 처음부터 펼쳐 "왜 이 판정인지"가 바로 보이게 */}
      <details className="fold" key={`why-${result.id}`} open={result.status !== 'go'}>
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
                  {f.key === 'vis' || f.key === 'ceiling' ? <span className="tag">공항 관측 참고</span> : null}
                  {f.station?.state === 'ok' && <span className="tag obs">✓ 정상</span>}
                  {f.station?.state === 'late' && <span className="tag late">⏱ 지연 {f.station.age}분</span>}
                  {f.status === 'unknown' && <span className="tag">✕ 정보 없음</span>}
                </div>
                <div>{displayText(f.text)}</div>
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
          {result.notes.length > 0 && <p className="muted small" style={{ marginBottom: 0 }}>※ {result.notes.map(displayText).join(' / ')}</p>}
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

      {/* 참고 병원 상세 — 1순위 점수 내역과 2~5순위 */}
      <details className="fold">
        <summary>{TERMS.refHospital} 상세<span className="fold-hint">{others.length ? `다른 후보 ${others.length}곳` : ''}</span></summary>
        <div className="fold-body">
          <p className="muted small hosp-hint">병원을 누르면 지도에 섬과 그 병원을 잇는 선이 표시됩니다. 다시 누르면 1순위로 돌아갑니다.</p>
          {[top, ...others].filter(Boolean).map((h, i) => {
            const rank = i + 1;
            const on = picked ? picked.hpid === h.hpid : rank === 1;
            // 1순위를 누르거나 이미 고른 병원을 다시 누르면 기본(1순위)으로
            const pick = () => onHospital?.(rank === 1 || picked?.hpid === h.hpid ? null : { hpid: h.hpid, name: h.name, lat: h.lat, lon: h.lon, rank });
            return <Hospital key={h.hpid} h={h} rank={rank} on={on} onPick={onHospital ? pick : undefined} />;
          })}
          {sun?.flight && <p className="muted small" style={{ margin: '8px 0 0' }}>직선거리 기반 교육용 추정: 기지 → {result.name} → {sun.flight.to} {sun.flight.km}km, 비행 {sun.flight.minutes}분 + 현장 {sun.flight.total - sun.flight.minutes}분</p>}
          <p className="muted small" style={{ margin: '4px 0 0' }}>점수 = 등급 + 병상 − 0.5 × (가장 가까운 후보보다 더 먼 거리 km). 교육용 설정값이며 실제 이송·수용 결정 기준이 아닙니다.</p>
        </div>
      </details>
    </>
  );
}

// HTTP 주소(비보안)에서도 동작하는 예비 복사: 보이지 않는 입력 상자에 넣고 선택 후 복사
function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function Hospital({ h, rank, compact, on, onPick }) {
  const click = onPick
    ? { role: 'button', tabIndex: 0, 'aria-pressed': !!on, title: '지도에 연결선 표시', onClick: onPick, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } } }
    : {};
  return (
    <div className={`hosp ${rank === 1 ? 'first' : ''}${onPick ? ' pickable' : ''}${on ? ' on' : ''}`} {...click}>
      <div className="top">
        <span><b>{rank}.</b> {h.name}{rank === 1 && <span className="best">{TERMS.refHospital}</span>}</span>
        <span className="score">{h.score}점</span>
      </div>
      <div className="muted small">
        {h.level}, {h.km}km{Number.isFinite(h.km) && <span title={`직선거리 ÷ 가정 순항속도 ${CONFIG.speedKmh} km/h (교육용 추정)`}> · 섬에서 비행 약 {Math.max(1, Math.round((h.km / CONFIG.speedKmh) * 60))}분</span>}, 응급실 <b style={{ color: h.bedsText.includes('과밀') ? 'var(--nogo)' : undefined }}>{h.bedsText}</b>
        {h.bedsState === 'missing' || h.bedsAge === null || h.bedsAge === undefined ? ' (병상 갱신 정보 없음)' : h.bedsAge >= 0 ? ` (병상 ${h.bedsAge}분 전 갱신${h.bedsState === 'late' ? ', 지연' : ''})` : ''}
      </div>
      {compact ? null : (
      <div className="calc">
        등급 +{h.breakdown.tier} / 병상 {h.breakdown.beds >= 0 ? '+' : ''}{h.breakdown.beds} / 거리 {h.breakdown.dist === 0 ? '0' : h.breakdown.dist}
        {h.extraKm > 0 ? ` (가장 가까운 후보보다 +${h.extraKm}km)` : ' (가장 가까운 후보)'}
      </div>
      )}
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
