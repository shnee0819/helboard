# HELBOARD (헬리보드)

> "이 섬에서 환자가 생기면, 지금 헬기가 올 수 있을까?"

인천 도서지역 응급헬기 출동 판단을 돕는 실시간 웹 상황판입니다.
기상청 지상·해양·공항 관측과 응급실 병상, 일몰 정보를 한 화면에 모아 `Go / 주의 / No-Go / 판단 불가`와 근거를 보여 줍니다.

※ 실제 운항 허가나 출동 결정을 대신하지 않는 **교육용 의사결정 지원 시뮬레이션**입니다.

- 과목: 지능사물인터넷 기말 프로젝트 (2026)
- 상세 기획: [docs/기획.md](docs/기획.md)

## 구조
```
공공 API (기상청 API허브 등) → 수집기 (10분마다) → SQLite → Next.js 웹
```
| 폴더 | 내용 |
|---|---|
| `collector/` | 10분마다 관측값을 받아 DB에 저장하는 수집기 |
| `lib/` | API 수집·파싱(`kma.mjs`), DB(`db.mjs`), 환경변수(`env.mjs`) |
| `scripts/` | 인천 센서 노드 목록 생성 |
| `data/stations.json` | 인천 센서 노드 48곳 (지상 AWS 26, 해양 20, 공항 2) |
| `app/` | 웹 화면 (Next.js) |

## 실행
```bash
npm install
# .env.local 에 KMA_API_KEY, DATA_GO_KR_KEY 입력 (저장소에 포함되지 않음)
node scripts/make-stations.mjs   # 센서 노드 목록 만들기
node collector/index.mjs --once  # 한 번 수집
node collector/index.mjs         # 10분마다 수집
npm run dev                      # 웹 (개발)
```

## 데이터 출처
기상청 API허브 (지상 AWS, 해양 관측, 공항 METAR), 공공데이터포털 (국립중앙의료원 응급의료기관 정보, 한국천문연구원 출몰시각). 공공누리 제1유형: 출처 표시.
