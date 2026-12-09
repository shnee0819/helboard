// 상황 요약 복사 텍스트 — 섬 상세 패널이 화면에 그리는 값만 조합한다 (판정·병원을 새로 계산하지 않음)
// 문구는 화면과 같은 displayText() 를 거친다. 개인정보(환자 이름·연락처 등)는 넣지 않는다.
import { displayText, TERMS } from './terms.mjs';

const LABEL = { go: 'Go', caution: '주의', nogo: 'No-Go', unknown: '판단 불가' };
const STATE = { ok: '정상', late: '지연', missing: '결측' };

const fmtDateTime = (iso) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString();
  return `${d.slice(0, 10)} ${d.slice(11, 16)}`;
};
// 화면과 같은 관측 나이 표현
const ageText = (age) => (age === null || age === undefined ? '관측 시각 정보 없음' : age < 0 ? '실제 최신 관측값(데모 시간 이동 중)' : `${age}분 전 관측`);

/**
 * @param {object} p
 * @param {object} p.result   judgeIsland 결과 (화면과 같은 view 기준)
 * @param {object} p.island   islands.json 의 섬 (name, group)
 * @param {Array}  p.hospitals 화면에 표시 중인 병원 목록 (순서 그대로)
 * @param {Array}  p.handovers 화면에 표시 중인 공개 인계점 데이터
 * @param {string} p.checkedAt 확인 시각 (view.snapshot.now)
 * @param {boolean} p.demo    데모 모드 여부
 */
export function buildSummary({ result, island, hospitals, handovers, checkedAt, demo }) {
  const f = Object.fromEntries(result.factors.map((x) => [x.key, x]));
  const sun = f.sun;
  const lines = [];
  lines.push(`[HELBOARD ${TERMS.sim} 상황 요약]${demo ? ' [데모 값 — 화면에서 바꾼 가상 값]' : ''}`);
  lines.push('');
  lines.push(`섬: ${result.name}${island?.group ? ` (${island.group})` : ''}`);
  lines.push(`확인 시각: ${fmtDateTime(checkedAt)}`);
  lines.push(`시뮬레이션 판정: ${LABEL[result.status]}`);
  lines.push(`핵심 근거: ${result.status === 'go' ? '설정된 교육용 기준을 모두 충족합니다.' : result.reasons.map(displayText).join(' / ')}`);

  // 참고 시각
  if (!sun || sun.status === 'unknown') lines.push(`${TERMS.refTime}: 산출 불가 (일출·일몰 정보 없음)`);
  else if (sun.afterHours) lines.push(`${TERMS.refTime}: 운항 시간 아님 (일출 ${sun.sunrise} ~ 운항 종료 ${sun.opsEnd})`);
  else if (sun.latestTakeoff) {
    lines.push(`${TERMS.refTime}: ${sun.latestTakeoff} (운항 종료 ${sun.opsEnd} 전 귀환 기준, ${sun.slackMin >= 0 ? `지금부터 ${sun.slackMin}분 남음` : `${-sun.slackMin}분 지남`})`);
  } else lines.push(`${TERMS.refTime}: 산출 불가`);
  if (sun?.flight) lines.push(`  └ 직선거리 기반 교육용 추정: 기지 → ${result.name} → ${sun.flight.to} ${sun.flight.km}km, 비행 ${sun.flight.minutes}분 + 현장 ${sun.flight.total - sun.flight.minutes}분 (실제 운항·귀환 시간을 보장하지 않음)`);

  // 임무 구간 전망 (판정과 별도)
  const m = result.mission;
  if (m && !sun?.afterHours) {
    lines.push(`임무 구간 전망(판정과 별도): 임무 약 ${m.minutes}분 동안 ${m.where} 바람 최대 약 ${m.reach} m/s → ${missionVerdict(m)} (지금 ${m.base} m/s + 실측 ${m.bandHorizon}분 변동폭 ±${m.band}${m.estimated ? ', 추정' : ''} m/s)`);
  }

  // 공개 인계점 데이터
  lines.push(`${TERMS.handover}: ${handovers.length ? handovers.map((h) => h.name).join(', ') : TERMS.noHandover}`);
  lines.push(`  └ ${TERMS.handoverNote}`);

  // 참고 병원 (화면 순서 그대로)
  if (result.islandHospital) {
    lines.push(`섬 안 의료기관(현장 1차 안정화 거점, 참고 순위 제외): ${result.islandHospital.name} / 응급실 ${result.islandHospital.bedsText}`);
  }
  const top = hospitals[0];
  if (top) {
    lines.push(`${TERMS.refHospital}: ${top.name} (${top.level}, ${top.km}km) / 응급실 ${top.bedsText} / ${bedsUpdated(top)}`);
    const next = hospitals.slice(1, 3);
    if (next.length) lines.push(`  └ 다음 후보: ${next.map((h) => `${h.name} 응급실 ${h.bedsText}`).join(', ')}`);
  } else lines.push(`${TERMS.refHospital}: 산출 불가`);

  // 관측 데이터
  if (f.wind) lines.push(`지상 바람(AWS): ${f.wind.station ? `${f.wind.text} — ${f.wind.station.name} ${f.wind.station.km}km, ${f.wind.station.label}, ${ageText(f.wind.station.age)}` : f.wind.text}${f.wind.substitute ? ` (주 관측소 ${f.wind.substitute.from} ${f.wind.substitute.fromState === 'missing' ? '결측' : '지연'}으로 대체)` : ''}`);
  if (f.route) lines.push(`경로상 기상: ${f.route.text}`);
  if (f.sea) lines.push(`해양 관측: ${f.sea.text}${f.sea.station ? ` — ${ageText(f.sea.station.age)}${f.sea.station.state === 'late' ? ' (지연)' : ''}` : ''}`);
  if (f.vis || f.ceiling) {
    const st = f.vis?.station ?? f.ceiling?.station;
    lines.push(`공항 METAR(공항 관측 참고 자료, 섬 현지 관측 아님): 시정 ${f.vis?.text ?? '-'} · 운고 ${f.ceiling?.text ?? '-'}${st ? ` — ${st.name}, ${ageText(st.age)}` : ''}`);
  }

  // 데이터 상태
  const late = [];
  const missing = [];
  for (const x of result.factors) {
    if (x.status === 'unknown') missing.push(x.name);
    else if (x.station?.state && x.station.state !== 'ok') (x.station.state === 'late' ? late : missing).push(`${x.name}(${STATE[x.station.state]}${x.station.age >= 0 ? ` ${x.station.age}분` : ''})`);
  }
  lines.push(`데이터 상태: ${!late.length && !missing.length ? '정상' : [late.length && `지연 — ${late.join(', ')}`, missing.length && `결측·정보 없음 — ${missing.join(', ')}`].filter(Boolean).join(' / ')}`);

  // 일몰 후 No-Go 일 때만 119 안내 (기상 No-Go 와 구분)
  if (result.status === 'nogo' && result.afterHours) lines.push('안내: 닥터헬기 운항 시간 밖입니다. 119항공대(소방헬기) 연계 관련 공식 절차를 확인하십시오.');

  lines.push('');
  lines.push('주의: 본 결과는 교육용 시뮬레이션이며 실제 출동·운항·병원 수용 결정을 대신하지 않습니다. 실제 판단은 관계 기관의 공식 절차를 따릅니다.');
  return lines.join('\n');
}

function bedsUpdated(h) {
  if (h.bedsState === 'missing' || h.bedsAge === null || h.bedsAge === undefined) return '병상 갱신 정보 없음';
  if (h.bedsAge < 0) return '실제 최신 병상값(데모 시간 이동 중)';
  return `병상 ${h.bedsAge}분 전 갱신${h.bedsState === 'late' ? ' (지연)' : ''}`;
}

// 임무 구간 전망 결론 문구 (화면과 같은 표현)
// polite: 화면용 합니다체 문장, 아니면 복사용 짧은 표현 (판단 내용은 같음)
export function missionVerdict(m, polite = false) {
  if (m.change === 'worse') return polite ? `${LABEL[m.status]} 기준을 넘을 수 있습니다.` : `${LABEL[m.status]} 기준을 넘을 수 있음`;
  if (m.status === 'go') return polite ? '기준 안입니다.' : '기준 안';
  return polite ? `현재도 ${LABEL[m.status]} 수준입니다.` : `현재도 ${LABEL[m.status]} 수준`;
}

// 섬 목록 카드용 한 줄 이유 — 판정을 만든 항목(지금 상태와 같은 단계)만 짧게. Go 는 null
export function shortReason(r) {
  if (!r || r.status === 'go') return null;
  if (r.status === 'unknown') {
    const miss = r.factors.filter((f) => f.core && f.status === 'unknown').map((f) => f.name);
    return miss.length ? `${miss.join('·')} 데이터 없음` : '데이터 부족';
  }
  const one = (f) => {
    switch (f.key) {
      case 'sun':
        if (f.afterHours) return '닥터헬기 운항 시간 밖';
        return f.status === 'nogo' ? '운항 종료 전 귀환 어려움' : '운항 종료 직전 귀환';
      case 'wind': return `지상 바람 ${f.value ?? '-'} m/s`;
      case 'route': return `경로 바람 ${f.value ?? '-'} m/s`;
      case 'sea': return '해상 강풍·높은 파도';
      case 'vis': return `시정 ${f.text}`;
      case 'ceiling': return `낮은 구름 ${f.text}`;
      default: return f.name;
    }
  };
  const list = r.factors.filter((f) => f.status === r.status).map(one);
  return list.length > 2 ? `${list.slice(0, 2).join(' · ')} 외 ${list.length - 2}` : list.join(' · ');
}
