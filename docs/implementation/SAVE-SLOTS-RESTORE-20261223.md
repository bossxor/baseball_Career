# 새 게임·복원이 마지막 슬롯을 함께 쓸 때

**기준:** `codex/tf-fast-season`의 `c2fbac29`, 설계 70·78. 기존의 계정당 활성 세이브 10개와 원본 미변경 정책을 적용한다.

- 생성과 복원 모두 같은 계정 행을 잠근 트랜잭션 안에서 재시도 여부와 빈 슬롯을 확인한 다음 세이브를 저장한다. 마지막 한 자리를 두 탭이 동시에 요청해도 한 건만 성공한다. 이미 확정된 요청은 슬롯이 가득 차도 조회할 수 있다.
- 복원 확정 POST의 응답을 잃으면 `GET /api/restores/{restoreRequestId}`로 그 계정의 활성화 결과만 확인할 수 있다. 다른 계정·미확정·없는 작업은 404다. 복원은 아직 동기 방식이다.
- 지원하는 v1 백업은 미리보기와 확정에 같은 검사를 적용한다. 본문 길이, 해시, 출처, 리비전, 게임 상태가 맞지 않으면 기존 저장을 건드리지 않는다. 구버전의 생략된 모드만 CAREER로 해석한다.
- 재현: `node --import=tsx --test apps/api/test/save-slot-recovery.test.ts`. 수정 전 마지막 1자리에 세 요청이 성공했고, 복원 결과 조회는 404였으며 게임 상태 없는 백업도 미리보기가 됐다. 수정 후 세 테스트 통과.
- 검증은 로컬 PGlite/합성 계정의 실제 Hono 경로다. 운영 Neon, 실기기, 운영 배포는 범위 밖이다.

## 실제 선수·구단으로 새 게임 시작

- 웹은 `POST /api/game-creations` 한 번에 `creationId, mode, creationSchemaVersion: 2, rulesVersion: "1.0.0", payload`를 보낸다. 커리어는 화면에서 선택한 선수·학교 값, 구단은 `{ clubId }`만 보낸다. 서버가 기존 게임 엔진의 초기화 명령을 실행해 실제 선수 또는 구단과 revision 1을 같은 트랜잭션에 저장한다. 입력이 틀리면 빈 슬롯도 명령 기록도 남지 않는다.
- 같은 계정·같은 ID·같은 값은 최초 성공 영수증을 그대로 돌려준다. 다른 값은 `409 CREATION_ID_REUSED`다. 응답을 놓쳤다면 `GET /api/game-creations/{creationId}`로 확정한 세이브를 찾는다. 이후 경기가 진행돼도 **영수증의 revision·phase는 최초 값**이다. 최신 게임 상태는 해당 세이브 조회로 읽는다.
- 구버전 클라이언트의 무-payload 생성과 기존 BOOT 후 명령 흐름은 유지한다. 새 웹을 옛 서버에 붙여도 `initialized`가 없을 때만 예전 두 번째 명령을 전송한다. v2 선택값을 확인할 수 없는 예전 ID는 v2로 덮어쓰지 않는다.
- DB에는 **`0004_save_activation.sql`**의 nullable 메타데이터 열만 추가한다. 기존 행을 수정·삭제하지 않는다. 새 복원의 요청 ID와 출처는 이 열에 따로 저장해 백업의 엔진 상태·RNG에 섞지 않는다. 이전 버전에서 이미 만든 복원은 기존 메타데이터를 읽는 경로를 유지한다.
- 경계: 이 구현은 동기 응답 또는 확정 영수증 조회다. 비동기 작업 큐·중간 진행률·미확인 작업 목록·ack까지 구현했다는 뜻은 아니다. 운영 DB 마이그레이션·원격 배포는 하지 않았다.
- 회귀 검사: `node --import=tsx --test --test-concurrency=1 apps/api/test/save-activation.test.ts apps/web/test/new-game-atomic-http.test.ts`. 잘못된 입력 후 재시도, 다른 소유자, 동일 ID로 바뀐 선택, 두 탭, 최대 길이 ID, 새 클라이언트의 응답 유실, 복원된 빈 세이브에서 선수 시작, 마이그레이션 재적용을 포함한다.

## 기기 단독 플레이와 모드 경계

- 기기 저장도 생성과 동시에 실제 선수나 구단을 같은 IndexedDB 트랜잭션으로 기록한다. 워커를 다시 시작한 뒤 같은 선택을 재전송해도 처음 받은 세이브 ID와 영수증은 같다. 변한 선택으로 같은 ID를 쓰면 덮어쓰지 않는다.
- 계정 API와 기기 워커는 **저장된 모드**를 기준으로 구단(`CLUB_*`), 커리어(`CAREER_*`, 기존 `UI_SEED/ADVANCE/CHOOSE`) 명령을 검증한다. 다른 모드의 명령을 보내도 상태·revision·영수증은 바뀌지 않는다.
- 검증: `apps/api/test/command-mode.test.ts`, 실제 빌드와 빈 Chromium 프로필을 쓰는 선택적 `apps/web/test/browser-atomic-device.mjs`. 브라우저에서 직접 입력·양방향 모드 오류·워커 재시작·계속하기를 확인한다. Android 실기기 검증과는 별개다.

### 실제 PostgreSQL 동시성 검증 (운영 Neon 아님)

새로 띄운 로컬 PostgreSQL 17.12에서 빈 슬롯 하나를 두고 생성과 복원 10건을 겹쳐 보냈다. 풀의 실제 연결 10개 중 한 요청만 성공하고 나머지 9건은 422였으며, 최종 활성 세이브는 정확히 10개였다. 외부 접속 없이 테스트 후 서버를 종료했다.

재현할 때는 폐기 가능한 로컬 테스트 DB에만 `PLAYBALL_LOCAL_QA_DATABASE_URL`을 지정하여 `node --import=tsx --test apps/api/test/save-slots-local-postgres.test.ts`를 실행한다. 일반 `DATABASE_URL`은 사용하지 않으며, 숫자 loopback 주소·`playball_qa_*` DB 이름·쿼리 옵션 없음 조건을 만족하지 않으면 **연결 전에** 실패한다. 설정이 없으면 이 별도 검사는 skip이다.
