# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

작업 지침(브랜치 규칙, 문서 갱신 의무, 검증 실행 시점 제한 포함)은 AGENTS.md를 따른다:

@AGENTS.md

## 명령

Node 24(`>=24 <25`), npm workspaces. 루트에서 실행한다.

```sh
npm ci
npm run dev            # rules 빌드 → API(tsx watch apps/api/src/server.ts, :3001) + Vite 웹
npm run lint           # eslint packages apps scripts
npm run typecheck      # rules·engine·db 빌드 후 각 워크스페이스 tsc + tsconfig.tests.json
npm test               # rules·engine·api 테스트 (tsx --test)
npm run test:web       # apps/web 테스트 (tsconfig 지정 필요)
npm run check          # lint→typecheck→test→test:web→build→verify:* 전체. 1~2시간 걸린다
npm run build:android  # Capacitor APK (apps/web/android, appId kr.againplayball.app)
```

단일 테스트:

```sh
npm run build --workspace @playball/rules && npm run build --workspace @playball/engine   # engine/api 테스트가 dist를 import
node --import tsx --test packages/engine/test/kbo-futures-depth.test.ts
npx tsx --tsconfig apps/web/tsconfig.json --test apps/web/test/native-us-flow-http.test.ts
```

- DB 테스트는 PGlite 메모리 DB(`packages/db/src/test-helper.ts`의 `createTestDb`)로 돌아 외부 DB가 필요 없다. 대용량 PostgreSQL·Neon·Managed Auth 테스트는 환경 변수가 없으면 skip된다.
- `docs/design/event-catalog-v2.json`·`event-occurrence-audit.json`을 바꾸면 `node scripts/generate-event-definitions.mjs`로 `packages/engine/src/event-catalogue.ts`를 재생성한다(직접 수정 금지, `verify:events`가 대조).
- 장기 네이티브 경로 검증은 `scripts/verify-native-kbo-*.mjs`, `scripts/m2-native-*.mjs`로 실제 엔진 명령을 수백 건 실행한다. 수 시간과 8GB 힙(`--max-old-space-size=8192`)이 필요하므로 한 번에 하나만 돌리고 체크포인트(`.local-verification/`)에서 재개한다.

## 구조

```
packages/rules   순수 규칙·상수(야구, 선수, 대학, KBO, 커리어)
packages/engine  결정적 시뮬레이션 엔진(시즌·경기·계약·병역·사건). rules에만 의존
packages/db      drizzle 스키마, 저장 상태 코덱(큰 상태를 부분 분할 저장), PGlite 테스트 헬퍼
apps/api         HTTP 서버와 명령 파이프라인
apps/web         React/Vite 화면 + Capacitor Android 셸
```

- **명령 파이프라인**: 모든 게임 진행은 `apps/api/src/engine-command.ts`의 `applyEngineCommand(state, command)` 하나를 거친다. 명령 `type` 접두사(`CAREER_SCHOOL_`, `CAREER_US_PLAY_`, `CAREER_KBO_…`)로 커리어 단계별 `career-*-shell.ts`에 분배하고, 셸이 엔진 함수를 호출해 다음 상태를 만든다. 명령은 `expectedRevision`으로 저장 리비전과 대조된다.
- **화면 투영**: 웹은 상태를 직접 해석하지 않는다. `career-flow-screen.ts`·`game-view-projections.ts`가 서버 측에서 화면 모델과 허용 명령 목록을 만들고, 웹은 내려받은 명령만 보낸다. 사건 화면이 없으면 웹에 '미지원'으로 표시된다.
- **기기 저장 모드**: 웹·Android 기본값은 서버 없이 돈다. `apps/web/src/local-api.ts`가 Web Worker(`local-game.worker.ts`)를 띄우고, 워커가 `apps/api/src`의 `applyEngineCommand`와 투영 코드를 그대로 import해 같은 HTTP 형태로 응답한다. API 코드를 바꾸면 기기 모드도 같이 바뀐다. `VITE_API_BASE`를 주면 계정 저장(서버)을 쓸 수 있다.
- **시즌 진행 속도**: 기본 CTA는 '이번 시즌 끝까지'다(설계 `docs/design/132-USER-PACING-YEARLY-FAST-FORWARD.md`). 서버는 시간 예산(`span-budget.ts`, `PLAYBALL_SPAN_BUDGET_MS`) 안에서 진행하고 `stop`(BUDGET·MONTH_END·EVENT·SEASON_END)을 돌려주며, 같은 저장 리비전에서 이어서 진행한다. 큰 사건이 열리면 멈추고 선택을 받는다.
- **설계 문서가 기준**이다. `docs/design/14-CANONICAL-DECISIONS.md`(확정 결정), 번호가 붙은 `docs/design/NNN-*.md`가 규칙을 정한다. 게임 규칙의 미정값은 임의로 정하지 않고 사용자에게 묻는다.

## 상태·인계 문서

- 최신 상태와 재현 명령: `docs/implementation/NEXT-SESSION.md`(최신 항목이 맨 위)
- 24경로 증명 현황과 막힌 원인: `docs/implementation/M2-CLOSURE-GAPS-20261106.md`
- 웹·Android 인계: `docs/implementation/M2-WEB-HANDOVER-20261106.md`, `M2-ANDROID-AUDIT-20261106.md`
- 실행 증거는 `docs/implementation/evidence/`에 남긴다. 수백만 줄짜리 `M2-CLOSURE-*-runtime*.json`, `.prof-us*/`, `graphify-out/`, `.local-verification/`은 로컬 전용이라 커밋하지 않는다.
- M2는 아직 완료가 아니다. 개별 테스트나 controlled 경로 통과를 전체 경로 증명으로 쓰지 않는다.
