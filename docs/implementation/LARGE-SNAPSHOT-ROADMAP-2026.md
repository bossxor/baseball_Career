# 장기 구단 세이브: 관리형 스냅샷 / 보존 출시 체크리스트

2026-12-29. [30일 실측](CLUB-CONTINUITY-30D-2026.md)은 정상 CLUB 데이터가 5MiB 경고 구간(12일차), 일반 백업 10MiB 한도(25일차 완결, 19일차 진행 중 일부 샘플)를 넘을 수 있음을 증명했다. 30일 160경기 상태를 저장한 격리 Hono/PGlite에서 실제 POST 백업 413, 원본 불변. 기존 READY 대용량 백업은 운영에 실제 존재한다는 증거 없이 합성 행으로만 재현했다.

## P0: 출시 전 필수

- 신규 일반 백업과 외부 파일/압축 해제의 10MiB 정책은 유지한다. 기존 대용량 READY 메타데이터는 `SERVER_RESTORE_REQUIRED`라는 별도 정책으로 표시, 외부 제공/복원 시 `BACKUP_REQUIRES_SERVER_RESTORE`를 반환한다. 내용 조회/전송은 하지 않으며 같은 목록의 작은 정상 백업은 사용할 수 있다. 신규 제한 거절은 원본 및 기존 백업을 삭제하지 않는다. 최근 기존 백업 ≥5MiB이면 현재 세이브의 크기를 추정하지 않는 안내만 표시한다.
- 실제 운영의 owner별 READY BACKUP 크기 분포, 기존 초과 ID/해시, 원본 saveId가 없는 보존 파일, 현재 DB/스토리지/PITR 정책을 승인된 읽기 전용 계정으로 별도 인벤토리한다. 비밀값, 전체 본문, 개인식별정보를 로그로 내보내지 않는다. 기존 대용량 백업의 정상 복원 지원 여부 확인 전에는 완전한 복구 지원을 출시 완료로 표시하지 않는다.
- 기존 행을 자동 삭제, 재압축, MIME 재분류, 잘라내기 또는 새 경력에 덮어쓰지 않는다. 관리형 복구는 인벤토리/체크섬, 실제 메모리·DB 비용 및 동시성 검증을 바탕으로 운영자가 허용한 별도 worker 정책으로 실행한다. 테스트 환경의 16–32 MiB 천장 예시는 생산 예산이 아니다.

## P1: 오래된 경기 증거와 현재 상태 분리

- Design 28: 불변 game_results (정정은 별도 버전), season_records aggregate/source watermark, day/health/career ledger를 정규화하고 현재 세계/로스터/일정 커서/RNG/pending job만 hot state에 유지한다.
- day30 실측: days 약4.58MB, records 약3.37MB, world 약3.35MB, health 약0.50MB. 일마감 evidence의 원본 canonical 문자열 중복을 immutable record version reference + canonicalization version + hash로 다시 구성할 수 있는지 동등성을 먼저 입증한다. 현재 증거/통계/경기 결과를 삭제해 크기 제한을 회피하지 않는다.
- 원장/현재 상태의 읽기 adapter와 엔진 동등성, 중단된 타석 cursor/RNG/XP/진행중 델타의 재개, 정정 기록과 과거 해시를 단계별 확인한다. 단순 DB 행 분리만으로 전체 engine hydration 비용이 없어지는 것은 아니다.

## P2: server-managed v2 snapshot (별도 구현 및 승인)

- Design 70: source revision 고정 및 owner lock 아래 consistent immutable section 참조와 job/quota 예약 생성, commit 뒤 worker에서 private owner scope chunk 저장/검증. 명시된 버전, raw/trusted 저장 byte, codec, section/order/chunk count, raw/stored SHA-256, attachment ref, source save/revision을 manifest에 기록한다.
- 합성 staging 테스트의 예: raw chunk ≤4MiB, manifest ≤64KiB, 총 32–64MiB 및 제한된 chunk 수. 생산 총량/worker 동시성/메모리/비용은 장기 시즌 부하와 provider 비용 검증 후 결정. 외부 사용자 업로드 및 10MiB 일반 파일 규칙과 분리한다. 모든 필수 section 길이/해시/version/invariant 만족 후만 READY, owner/path 검증, retry 동일 job ID와 bounded backoff, 원본 무변경.
- v2 restore: metadata/owner/READY/version, 승인된 worker 제한 및 slot 예약(active+reserved≤10), bounded chunk 검증, 새 ID/동일 논리 identity·RNG/hash 보존, staging validation, 최종 ACTIVE/receipt atomic activation. 실패는 staging만 정리; 원본 및 READY 백업 불변. 기존 v1 receipt/revision 의미를 몰래 바꾸지 않는다.

## P3: 보존 및 비용

Design 06/29: 시즌 종료 자동 백업 1개, latest automatic 10/manual 10은 승인된 정책 후 도입. 새 READY 검증 전에 과거 last-good 삭제 금지; 활성 복원/job/attachment 참조 보호, owner-scoped dedup만 허용, hard budget 도달시 신규 작업 명시 거절, 참조 없는 staging/파일에만 grace GC. 보존·PITR 복원 리허설, 요청/비용/DB p95/heap/backup failure 중앙 알림 설정. 기존 대용량 파일은 인벤토리 및 승인 전 별도 보존.

**현 상태:** 일반 백업/새 슬롯 복원 및 레거시 메타데이터 안전 표시는 로컬 검증됨. 대용량 관리형 영구 저장, 자동 백업/보존 정책, 실제 운영 전수 인벤토리/복원 검증은 아직 미완료. 프로토타입은 오직 격리 합성 테스트에서만 시도하고, 일반 후보에 자동 통합/배포하지 않는다.
