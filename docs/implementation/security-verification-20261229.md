# 보안 구현 검증 및 운영 배포 체크리스트 (2026-12-29)

## 범위와 판정 방법

기준은 `main`의 `c28e305` (2026-12-19) 로컬 작업본이다. 로컬 보안 개선 및 테스트와 운영 환경 점검을 분리한다. GitHub 설정·운영 서버·Neon 계정에는 접근하거나 변경하지 않았다. **아래 화면/설정의 정상 판정은 실제 운영 환경에서 확인한 후 기록한다.** 비밀값, 실제 토큰, DB 접속 문자열은 증거에 넣지 않는다.

상태: **정상**은 실제 확인한 범위에서 통과, **취약**은 재현되거나 코드에서 확인된 결함, **확인불가**는 운영·외부 접근 또는 추가 테스트가 필요함을 뜻한다. 개선 후보가 로컬에 있어도 배포된 상태로 간주하지 않는다.

## 10개 보안 항목별 운영 확인

| 우선순위 | 항목 | 로컬 소스 근거 / 개선 | 현재 운영 판정 및 확인할 조치 |
| --- | --- | --- | --- |
| P0 | ① 비밀값 노출 | `.gitignore`는 `.env*`, 키스토어를 제외하고 `.env.example`만 허용한다. 예제 환경 변수는 실제 연결값을 담지 않아야 한다. | **확인불가**: 전체 브랜치/태그/이력, Actions 로그/산출물 및 운영 환경을 값 마스킹 방식으로 검사. 유출 발견 시 키 폐기·재발급·사용 내역 점검 후 이력 정리. |
| P0 | ② 관리자 접근 / MFA | `apps/api/src/auth.ts`·`server.ts`에서 운영 dev 인증 차단, 개발 서버 루프백 제한, Managed Auth JWT 서명·필수 클레임 및 ACTIVE allowlist 검증. | **확인불가**: GitHub와 DB/호스팅 관리 계정 MFA, 앱 관리자 역할별 최소 권한 및 세션 폐기, 실제 Neon 토큰 통합 시험. |
| P0 | ③ DB 외부 접근 / 권한 | `packages/db` 스키마와 API 조회에서 소유자 구분; 앱 런타임과 마이그레이션 연결 변수를 분리한다. | **확인불가**: 네트워크/IP 접근 제한, TLS 검증, 실사용 DB 역할의 최소 권한과 RLS 정책, 타 계정 격리 및 존재 여부 누출 회귀시험. |
| P1 | ④ SQL injection / XSS | Drizzle 쿼리 바인딩, 입력 검증과 React 렌더링, API `nosniff`·CSP·프레임 제한 등 방어. 라이브러리 취약점 패치 후보는 잠금 파일로 재현. | **확인불가**(전체 운영): 동적 raw SQL/HTML 삽입점 검토, 미신뢰 입력의 저장·표시 경로 검증, 정적 웹 호스트 CSP/HSTS 설정 확인. |
| P1 | ⑤ 방화벽 / 포트 / SSH | API `HOST`의 개발 인증용 루프백 보호. 저장소만으로는 운영 연결 경로·SSH 규칙을 확인할 수 없다. | **확인불가**: 외부 HTTPS만 공개, DB/앱 포트 사설화, SSH 사용 시 관리 IP/VPN 제한 및 키 인증, root/비밀번호 로그인 차단. |
| P1 | ⑥ 로그인 및 API 요청 횟수 제한 | `apps/api/src/request-controls.ts`의 사용자별 제한 및 JSON 본문 크기 제한(429/413); 오류 응답에도 보호 헤더. | **확인불가**(전 구간): 인증 전 IP/네트워크 제한, Neon 로그인 실패 제한, 멀티 인스턴스 공유 쿼터와 연결/실행 시간 제한은 신뢰 가능한 게이트웨이·인증 서비스에서 보완. |
| P1 | ⑦ 유료 API 과금 방지 | API 및 DB 코드에서 별도 유료 모델/결제 연동은 이번 소스 검사에서 확인되지 않았다. DB·호스팅 등 사용량으로 비용 발생 가능. | **확인불가**: 실제 제공자별 예산 한도/고지, 사용자별·전역 쿼터, 이상 사용 차단·비용 급증 알림, 중단/복구 절차 확인. |
| P1 | ⑧ 라이브러리 보안 업데이트 | lockfile에 보안 패치 반영, CI에서 잠금 파일 기준 high+ audit 독립 단계 추가(개발 의존성 포함). | **확인불가**(배포 버전): 운영 산출물의 버전 및 배포 여부 확인. 남은 moderate 항목도 추적·정기 재점검. |
| P1 | ⑨ 이상 접속 탐지 / 알림 | API 오류 로그의 요청 ID 상관분석과 비밀 예외 텍스트 제거. | **확인불가**: 401/403/429/5xx, 관리 권한 변경·DB 사용량·비용 급증 알람을 실제 수신처와 연결해 테스트. |
| P1 | ⑩ 자동 백업 / 복원 | 게임별 private 백업 및 복원 API와 M7 사용자 격리·해시 검증. | **확인불가**: 서비스 DB 전체의 자동 백업·PITR·보존 기간, 별도 백업 보관, 실서비스와 분리된 복원 리허설. 게임 세이브 API가 DB 재해복구를 보장하지는 않는다. |

## 실제 배포 전 체크 (서비스 설정 변경 전 담당자 승인 및 복구 계획 필요)

- [ ] **시크릿/권한:** 전체 Git 이력 및 태그의 비밀값 스캔 결과를 값 없이 기록하고, GitHub Secret Scanning/Push Protection 지원·활성 여부 및 Actions Secret/Environment 접근 정책을 확인한다. 장기 토큰·불필요한 OAuth 권한은 제거 여부를 검토하고 실제 폐기 전 사용 영향 및 대체 자격증명을 준비한다.
- [ ] **관리 계정:** GitHub 및 Neon/호스팅 계정 MFA와 복구 수단, 역할별 권한, 공유 관리 계정 사용 여부, 토큰 만료/최근 사용을 확인한다. 앱의 `auth_allowed_subjects` ACTIVE/REVOKED 상태와 역할/관리자 작업 권한은 각기 확인한다.
- [ ] **서버 인증:** 운영에서 반드시 `NODE_ENV=production`; `AUTH_MODE=dev` 금지. `NEON_AUTH_BASE_URL`은 운영 Managed Auth HTTPS 주소만 사용(사용자정보·쿼리·fragment 불허). JWT `iss`/`aud`는 이 주소의 origin, `exp`·`sub`와 EdDSA 서명 필요. 운영 공급자의 실제 토큰과 JWKS 회전 시 신규·만료·폐기 토큰의 승인/거부를 테스트한다. 여전히 인증/DB가 미설정된 로컬 상태의 `/api/health` 성공만으로 운영 준비를 판정하면 안 된다. `/api/ready`와 보호 엔드포인트 인증/권한 테스트를 함께 수행한다.
- [ ] **개발 환경:** `AUTH_MODE=dev`는 PGlite/루프백 로컬 테스트 전용이며 `HOST=127.0.0.1` (또는 `::1`/`localhost`)만 허용. 프로덕션/원격·APK에 `VITE_DEV_TOKEN`을 넣지 않는다. Vite 환경 값은 클라이언트 빌드에 노출될 수 있으므로 비밀값 사용 금지.
- [ ] **네트워크:** TLS 종료 및 HTTPS 리다이렉션·HSTS를 게이트웨이에서 검증한다. API를 게이트웨이 뒤에 두고 외부에서 API/DB 포트 직접 접근을 차단한다. PaaS의 `HOST=0.0.0.0` 바인딩은 해당 사설/게이트웨이 경계가 있을 때만 허용한다. SSH 자체가 없는 PaaS라면 해당 사항 없음으로 기록한다. 브라우저 허용 origin은 `CORS_ORIGINS`에 실제 운영 출처만 설정한다.
- [ ] **DB 권한:** `DATABASE_URL`은 런타임 최소 권한 전용 역할, `DATABASE_URL_DIRECT`는 별도로 보호된 마이그레이션 전용 역할로 분리한다. TLS 인증서 검증, IP 접근 정책, DB/테이블·스키마 권한과 RLS 정책(적용 시 풀 연결 간 사용자 컨텍스트 분리)을 확인한다. 현재 애플리케이션 소유자 검증을 RLS 검증으로 대체하지 않는다. 별도 스테이징 사용자 A/B의 쓰기·읽기·복원·내보내기 교차 권한 시험을 통과해야 한다.
- [ ] **요청 제한:** `API_MAX_REQUESTS_PER_WINDOW=180`, `API_RATE_LIMIT_WINDOW_MS=60000`, `API_RATE_LIMIT_MAX_SUBJECTS=10000`, `API_MAX_BODY_BYTES=65536` (정수) 기본값에서 실제 부하·클라이언트 동작을 확인한다. 이 제한은 인증 후, 프로세스별 고정 창이며 여러 복제본의 합산 제한은 아니다. 로그인과 인증 실패 트래픽, 공개 readiness, 연결/동시 실행 수/시간 및 느린 업로드에 대한 예산은 신뢰된 upstream/gateway에서 적용한다. 429의 Retry-After 및 413을 클라이언트가 처리하는지 확인한다.
- [ ] **비용:** Neon/호스팅 등 실제 서비스 목록, 책임자, 비용 기준선, 월·일별 상한 및 경고를 기록한다. 각 플랫폼이 예산 초과 자동 차단을 지원하는지 확인하고, 알림만 있는 경우 별도의 차단·수동 대응 경로를 둔다.
- [ ] **로그:** 요청 ID로 추적하되 인증 토큰, DB 접속 URL, 사용자 입력 전체 및 비밀값은 로그에 남기지 않는다. 보안 이벤트/오류율·비용 급증 알림을 시험하고 담당자·수신·대응·보존 기간을 확인한다. 정상 업무를 방해하지 않는 테스트 이벤트로만 확인한다.
- [ ] **백업:** 운영 DB의 복구 목표(RPO/RTO), 백업 보존 기간·PITR, 암호화 및 접근 제한을 확정한다. 격리된 새 환경으로 복원 후 스키마·대표 세이브·M7 export/restore·계정 격리를 검증하고, 삭제/변경은 복원 성공 및 승인 이후에 진행한다.
- [ ] **배포:** CI `checks`의 기능 검증 및 `security-audit`를 보호 브랜치의 required checks로 설정할지 검토한다. 정적 웹·서버 빌드·APK는 각 환경의 실제 설정을 담아 별개로 확인하고, 승인된 커밋과 롤백할 이전 산출물 버전을 기록한다.

## CI 근거와 로컬 재현

- 공개 Actions의 2026-12-23 `review/baseball-lineup-20261223` [#519](https://github.com/bossxor/baseball_Career/actions/runs/51333309943/job/158585794013)는 `npm ci` 성공, `npm run check` 실패(exit 1), `npm run smoke` 스킵. 실패한 `check` 내부 상세 원인은 미확인.
- 별도 `review/baseball-web-20261223` [#500](https://github.com/bossxor/baseball_Career/actions/runs/51330517345/job/158576251231)는 `npm ci` 성공, check에서 타입 불일치(`Response | Promise<Response>` vs `Promise<Response>`, exit 2), smoke 스킵. 다른 리뷰 브랜치의 결과이며 `main` 기준 결함으로 단정하지 않는다. 이전 [#498](https://github.com/bossxor/baseball_Career/actions/runs/50519569489) 성공도 별도 브랜치 결과이다. API rate-limit 때문에 공개 HTML/job annotation 수준으로만 확인했다.
- 두 실패 실행은 기존 `actions/*@v4`의 Node 20 런타임 경고를 포함한다(실패 원인으로 단정하지 않음). `ci.yml`에서 Node 24를 사용하는 공식 checkout v5.1.0와 setup-node v5.0.0를 각각 검증한 커밋 SHA로 고정했다. 읽기 전용 권한 유지, checkout 인증정보 보존 해제, `.nvmrc` 사용. 별도 `security-audit` job은 `npm audit --package-lock-only --audit-level=high`를 실행해 기능 검증이 audit 결과에 가려지지 않도록 한다. lockfile audit는 2026-12-29 로컬에서 종료코드 0 (high/critical 0, moderate 4) 확인. 최종 lockfile 별도 설치의 `npm audit --omit=dev`도 종료코드 0(취약점 0), 전체 high+ gate 통과를 확인했다. 공급자 권고는 시간에 따라 바뀔 수 있다.
- 원래 `npm run check`와 `npm run smoke`는 그대로 유지한다. 작업 환경의 IPC 제한에 `tsx` CLI가 막히면 실패로 표시하고, 동일한 Node 테스트 glob을 `node --import tsx --test --test-concurrency=1`로 직접 실행하여 보조 증거를 생성한다. 해당 제약 환경 우회는 실제 GitHub Actions 통과나 프로덕션 검증과 동일하지 않다. 전체 체크 결과는 최종 결합된 변경본에서 확인한다.
- 운영/제공자 설정 증거가 없으므로 위 항목의 실제 운영 정상 여부 판정과 배포 승인은 후속으로 남긴다.

공식 참고: [Managed Auth JWT](https://neon.com/docs/auth/guides/plugins/jwt), [checkout v5.1.0](https://github.com/actions/checkout/releases/tag/v5.1.0), [setup-node v5.0.0](https://github.com/actions/setup-node/releases/tag/v5.0.0), [Hono 권고](https://github.com/advisories/GHSA-h7mg-cq63-vhpq), [Drizzle 권고](https://github.com/advisories/GHSA-gpj5-g38j-94v9), [Vite 권고](https://github.com/advisories/GHSA-p4f5-76q4-ffq7).

## 6개 작업영역 결합 검증 (2026-12-29 KST)

- 기준 커밋: `c28e305cfde5b7dc077eb8132e828883b1b22714` (공개 `main`); 원격 변경/배포 없음.
- `npm ci --ignore-scripts`, 전체 `npm run lint`, `npm run typecheck`, `npm run build`: 통과.
- API 회귀: 39 통과, 실패 0, Neon 실제 연결 및 Managed Auth 통합 2건은 환경 미제공으로 건너뜀.
- 웹 회귀: 29 통과, 실패 0. Android API 주소 제한 회귀 2 통과. Node `--import tsx`로 기존 동일 테스트 파일을 직접 실행(이 환경의 tsx CLI IPC 제한).
- `verify:design`(정적 검사 10개), `verify:events`(99개 이벤트/164개 선택), `verify:android`(정적), `verify:assets`, `smoke`: 통과. Smoke는 로컬 빌드 산출물과 API 경로만 확인.
- `npm audit --audit-level=high`: 통과, high/critical 0; `npm audit --omit=dev`: 취약점 0. 개발용 Drizzle Kit 경로의 esbuild 권고로 moderate 4건 남음. 28건에서 4건으로 감소.
- 전체 엔진/규칙 728개 회귀 테스트(실패/건너뜀 0) 및 독립 컴파일 골든 SHA256 일치 확인 완료. 실제 브라우저, Android APK 빌드, 운영 DB/인프라, GitHub Actions 실행은 미검증.

## 2차 보안 및 2026년 디자인 개선 (17:27 KST 중간 검증)

- 공개 readiness DB 호출 single-flight/2초 제한, 인증 세션 자발적 로그아웃과 계정 전환, 운영 HTTPS API 주소 검증, 저장 모드/리비전·입력·동시성 검증, 사용자별 시간당 백업 10개 제한(기존 백업 삭제 없음), 실서비스 DB 테스트 명시적 opt-in, 전용 마이그레이션 승인/대상 주소와 런타임 TLS 검증 추가.
- 2026 홈/커리어/구단/의사결정/로그인 디자인 및 직접 제작한 일러스트 2종(WebP 데스크톱/모바일), 서체 WOFF2 파생(기존 원본/라이선스 보존, 합계 11,413,012→4,099,436 바이트), 320/390/768/1440 및 200% 확대 포함 실제 Chromium 반응형 25개 통과. 실제 빌드 체험 모드로 선수 생성→1경기 진행→구단 선택/시즌 시작도 390/1440 통과. 실제 운영 계정/저장 아님.
- 별도 브라우저+Hono+임시 PGlite 연동: CAREER 4일차, CLUB 31→32일(5개 제한된 명령으로 완결), 백업 해시/미리보기/새 슬롯 복원/재열기 및 원본 보존, 타 합성 계정의 접근 차단 확인. 총 59개 API 응답, 서버 5xx와 브라우저 예외 없음. 당시는 저장 화면 일부가 미구현이어서 백업/복원 API를 브라우저에서 직접 호출했다.
- 2차 1차 결합 검증: lint/typecheck/build, 웹 43/43 및 정적 검증·smoke·audit·verify:engine 통과. API 56개 중 53통과/2 실제 Neon 건너뜀/1 마이그레이션 검증용 자식프로세스 5초 타임아웃(동시 검사 환경). 자식 검사 제한 30초로 조정하여 실제 구성 검증 6개 통과(실제 DB 연결 없음). 최종 결합 결과는 후속 항목 참조.
