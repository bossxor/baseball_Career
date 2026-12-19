# 다시, 플레이볼

야구 선수 커리어·독립 구단 운영 시뮬레이션. 고교/대학 진로와 KBO 지명·계약·양 리그 시즌/포스트시즌·성장·NPC 운영·병역 복귀를 순수 엔진으로 구현 중입니다. 시즌 중 타 구단 잔여 계약 수락까지 연결했고 전체535/535·check/HTTP smoke를 통과했습니다. 최신 범위와 실제 검사 결과는 [진행률](docs/design/STATUS.md)·[인계](docs/implementation/NEXT-SESSION.md)를 따릅니다. 실제 플레이 UI·계정·DB·APK와 미국 리그 진행은 남아 있습니다.

## 개발 시작

Node.js 24 LTS와 npm을 사용합니다. 로컬 디스크에 Git checkout을 만들고 저장소 루트에서 실행하세요.

```sh
npm ci
npm run check
npm run smoke
npm run dev
```

웹 주소는 개발 서버 출력에 표시됩니다. API 기본 주소는 http://127.0.0.1:3001 입니다.

- **로컬 체험(웹 API 주소 미설정):** 로그인 없이 가상 선수나 구단을 만들 수 있습니다. 새로고침하거나 창을 닫으면 진행이 초기화되며 실제 세이브를 만들지 않습니다.
- **API 연결:** 웹 환경에 `VITE_API_BASE`를 설정하면 서버 로그인/세이브 경로를 사용합니다. 저장 유지 여부는 연결한 서버의 계정과 저장소 설정을 확인하세요.
- **Android:** 구성 검사와 실제 기기에서의 로그인·저장 확인은 별개입니다.

`npm run start`는 빌드된 API만 실행하며 웹 정적 배포는 별도입니다.

## 이어서 작업하기

- [구현 진행·다음 작업](docs/implementation/PROGRESS.md)
- [개발 환경과 검증](docs/implementation/DEVELOPMENT.md)
- [설계 시작점](docs/design/START-HERE.md)
- [구현 순서 M0~M9](docs/design/120-IMPLEMENTATION-ROADMAP.md)

`docs/design`의 정적 설계 검증과 실제 앱 실행 검증은 별개입니다. 세이브·인증·DB·Android 검증은 해당 기능을 구현한 뒤 기록합니다. 비밀값은 `.env` 등에만 두고 Git에 올리지 않습니다.
