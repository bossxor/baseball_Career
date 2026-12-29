# L04 구단 엔진 7일 진행·저장점 재개 실검증 (2026-12-29)

## 결과: 제한된 실주행 및 재개 **PASS**

기준은 phase2 로컬 작업본에서 복사한 동일 엔진/rules 소스 및 rules dist, lockfile, Node 24.24.0, 고정 seed의 독립 LG 구단 L04 실행이다. 실제 구현된 양 리그 경기와 일마감만 진행했다. 중간 결과를 복제/조작하거나 50시즌 완료로 표시하지 않았다.

| 검증 | 관찰 결과 |
| --- | --- |
| 연속 일마감 | 세계일 31~37, **7개 연속 일마감** |
| 실제 완료 경기 | **40경기**: KBO 20, Futures 20 (정확히 해당 7일의 일정과 일치) |
| 기록 원장 | 경기 40건, revision 40, 중복/누락 없음. 양 리그 중복 출장 0 |
| 건강 원장 | 경기/팀별 고유 영수증 80건, 부상 1건 상태 일치 |
| 양 리그 정합 | 승/패 수 동등, 무승부 2팀 단위, 득/실점 총합 일치 |
| 구단 세계 | 500명 선수, roster/계약/예산 검증 함수 통과, 피로 0~100 범위 |
| 마지막 일마감 재호출 | duplicate=true, 세계/건강/일마감 원장 객체 그대로(추가 처리 없음) |
| 중간 저장점 | 3일 마감, 22경기 완료, Futures 다음 진행 중 경기 PA cursor **14** |
| 재실행 | 종료한 별도 Node 프로세스에서 압축 저장점을 읽고 7일까지 재개 |
| 재개 일치 | 전체 canonical checkpoint SHA256·원본 JSON SHA256·기록 원장·건강 원장 해시 모두 기준 실행과 정확히 동일. 저장점 이전에 완료된 모든 경기 기록 불변, 저장점 원본 불변 |
| 시간 및 자원 | 기준 23회 chunk, 25.5초; 재개 11회 chunk, 8.1초. 관측 최대 heap 175MiB. 중간 3,374,471 bytes JSON → 276,677 bytes gzip. 마지막 상태는 3,654,840 bytes JSON 해시만 기록 |

최종 canonical checkpoint SHA256: `4f4fdc83f2e10160f56ea761047d68d3e1658491dd5cdb4f1d7596e8ce9ef82c`.

## 방법 및 제한

`verify-club-continuity.mjs`는 엔진 소스와 규칙 빌드만 읽고 외부 데이터베이스/인증/네트워크는 사용하지 않는 선택적 검증 실행기다. 저장점에 소스·lockfile·실행기·Node 버전 지문과 압축/원본 SHA256을 기록한다. 재개 전에 모두 확인한다. 7일 목표, 단계당 최대 160회 호출/240초, 외부 강제 종료 300초, 원본 저장점 48MiB 이하/압축 16MiB 이하, Node heap 상한 1536MiB를 설정했다. 실제 실행은 모두 한도 이내였다. 저장점은 진행 중 경기 상태를 포함하며, 중간 구간을 생략하지 않았다.

**아직 미검증:** L04 50시즌 × 10 seed 균형, 전체 정규시즌 및 포스트시즌/연도 전환의 연속 실주행, L01~L03·L05~L12 장기 실험, V05 24개 경로 전수, 다양한 부상/로스터 이벤트·시장, 사용자 실제 DB 저장/복구·기기 종료/실기기. 본 결과는 1개 seed의 7일 smoke 및 재개 증거이고 전체 L04 균형 판정은 코드 상태 그대로 `INCONCLUSIVE`, `seasonsClosed=0`, `report=RUNNING`이다. L04의 현재 장기 실행 래퍼가 시즌 종료 이후 다음 연도를 자동 연결한다고 주장하지 않는다.

## 독립 재현

동일 엔진/rules 소스, 규칙 dist, lockfile, Node 버전의 격리 작업본 루트에서 프로젝트 의존성 및 rules 빌드를 준비하고 scripts/ 실행기를 사용한다. 기준/재개는 별도 프로세스로 실행하고 로그 및 지문을 비교한다.

```sh
node --max-old-space-size=1536 --import tsx scripts/verify-club-continuity.mjs baseline /path/to/isolated/evidence
node --max-old-space-size=1536 --import tsx scripts/verify-club-continuity.mjs resume /path/to/isolated/evidence
```

증거: `baseline.log`, `resume.log`, `baseline-summary.json`, `resume-summary.json`, `midpoint-meta.json`, `midpoint.json.gz`. 기준/재개 요약 전체 일치, 압축 저장점의 해시를 별도로 다시 검증했다. 압축 파일은 순수 합성 게임 fixture이며 운영 세이브나 계정 정보가 아니다.
