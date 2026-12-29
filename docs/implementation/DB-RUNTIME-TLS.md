# DB 런타임 연결 보안

- 운영 및 원격 TCP DB 연결은 명시적인 검증 TLS 설정이 필요하다. 표준 접속 URL에 sslmode=verify-full을 사용한다.
- 기존 Neon sslmode=require 연결은 환경 변수나 파일을 변경하지 않고 프로세스 내에서 verify-full로 강화된다. PGSSLMODE=verify-full 또는 이전 require 설정도 엄격한 모드로 변환한다.
- sslmode=disable/no-verify/prefer/verify-ca, SSL 비활성화 요청, 실제 접속 호스트를 바꾸는 URL 쿼리 옵션도 검증하며 NODE_TLS_REJECT_UNAUTHORIZED=0 등 검증 우회 설정은 허용되지 않는다. 대상/자격 증명을 오류에 출력하지 않는다.
- sslrootcert/sslcert/sslkey 같은 명시적인 인증서 파일은 유지된다. 별도 CA를 사용하는 경우 실제 서버의 신뢰 체인과 호스트 검증을 스테이징에서 확인한다.
- 비운영 루프백 및 로컬 Unix 소켓 개발 연결에는 평문 연결을 허용한다. 원격 또는 운영 TCP 연결에는 명시적 TLS 설정이 없으면 시작을 거부한다.
- 이 검증은 합성 설정과 실제 드라이버의 비연결 구성 검사로 수행했다. 실제 운영 DB의 TLS 연결, 인증서 및 서버 구성은 확인하지 않았으며 배포 전 승인된 환경에서 검증해야 한다.
