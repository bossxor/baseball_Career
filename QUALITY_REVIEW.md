# 다시, 플레이볼 | 사용자 관점 검수

기준: 기본 브랜치 main · [4885afcb](https://github.com/bossxor/baseball_Career/commit/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715) · 2026-12-19

## 먼저 고칠 것: 체험 진행을 실제 세이브로 오해할 수 있음

**P1 · 코드 확인.** API 주소를 주지 않으면 웹은 로그인 없이 열리고 메모리 전용 데이터로 동작한다. 생성 직후에는 “방금” 저장된 선수로 표시하지만 페이지를 다시 열면 메모리가 새로 생긴다. 실제 서버 세이브 손실을 뜻하지 않는다. [모드 선택](https://github.com/bossxor/baseball_Career/blob/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715/apps/web/src/main.tsx#L13-L29) · [기본 데이터 공급자](https://github.com/bossxor/baseball_Career/blob/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715/apps/web/src/App.tsx#L55-L61) · [저장소 수명](https://github.com/bossxor/baseball_Career/blob/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715/apps/web/src/fixtures.ts#L110-L116) · [생성 직후 표시](https://github.com/bossxor/baseball_Career/blob/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715/apps/web/src/fixtures.ts#L162-L173)

- 재현 절차: API 주소 없이 웹 시작 → 가상 선수 생성 → 홈의 세이브 확인 → 새로고침. **완료 기준:** 체험이라면 만들기 전에 “새로고침 시 초기화”를 알리고, 실제 저장 모드라면 같은 계정으로 재접속해 선수가 남아야 한다.
- **P2 · 처음 실행하는 사람용 문서.** README는 UI와 미국 리그 진행이 남았다고 요약하지만 화면 라우팅과 진로별 기능이 이미 있어 “무엇을 지금 직접 해 볼 수 있나”를 판별하기 어렵다. 로컬 체험 / API 연결 / 실기 검증을 나누고 각각 첫 성공 화면과 저장 수명을 한 줄로 적자. [현재 소개·시작 방법](https://github.com/bossxor/baseball_Career/blob/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715/README.md#L3-L25) · [화면 목록](https://github.com/bossxor/baseball_Career/blob/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715/apps/web/src/App.tsx#L16-L37)
- **P2 · 회귀 검사 범위.** 주소 형식 검사 전용 테스트 파일이 있으나 루트 check의 명령 목록에서 이 테스트를 직접 실행하지 않는다. CI의 기본 검사에 포함 여부를 명시하자. [루트 스크립트](https://github.com/bossxor/baseball_Career/blob/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715/package.json#L13-L29) · [전용 테스트](https://github.com/bossxor/baseball_Career/blob/4885afcb22bb80cf6f1036ca00cfa0df1f2ce715/scripts/assert-android-api-base.test.mjs#L10-L31)

## 이번 검증과 한계

Node 24.24.0, 저장소 루트에서 실행: `node --test scripts/assert-android-api-base.test.mjs` **2/2 통과**(문자열 판정, 외부 접속 없음), `node scripts/verify-android-shell.mjs` 통과(구성만), `node scripts/verify-release-assets.mjs` 통과(폰트 두 종 및 출처). README의 535건은 이전 기록이며 이번 실행 수가 아니다. 실계정·DB·APK, 전체 npm check와 실제 브라우저 화면은 이번에 검증하지 않았다.
