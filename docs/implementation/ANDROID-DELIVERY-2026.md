# Android 패키징 준비 검증 — 2026-12-29

## 현재 판정

**정상(로컬 웹 빌드 및 Capacitor Android 자산 동기화)** / **확인불가(네이티브 APK 조립·서명·설치·실기기 동작)**.

Dot 클라우드의 격리된 phase2 복사본에서 최신 웹 소스 및 잠금 의존성을 사용했다. 실서비스 API나 인증 주소 대신 예약된 `.invalid` HTTPS 주소를 사용한 **빌드/복사만** 수행했고, Gradle APK 조립·키스토어 생성·서명·설치·배포·운영 접속은 실행하지 않았다. 합성 주소가 포함된 복사본은 앱 배포 대상이 아니다.

## 실제 수행한 검증

| 확인 | 결과 |
| --- | --- |
| Node/npm 및 Capacitor | Node 24, npm 11, 설치된 Capacitor CLI/Core/Android 8.7.2 |
| 정적 Android shell | `node scripts/verify-android-shell.mjs` 통과 |
| API 주소 안전 검사 | `node --test scripts/assert-android-api-base.test.mjs` 2/2 통과. 격리 smoke용 `.invalid` HTTPS 주소 허용 확인(실제 연결 시험 아님) |
| 운영 모드 웹 빌드 | `npm run build --workspace @playball/web` 타입 검사 및 Vite 빌드 통과 |
| Capacitor 실제 동기화 | 로컬 설치 CLI의 `cap sync android` 종료 0, 웹 복사·설정 생성·플러그인 갱신 성공 |
| 자산 복사 무결성 | Vite dist 11개 파일 5,091,434 bytes 전체 SHA256 일치. Capacitor가 `cordova.js`, `cordova_plugins.js` 두 shell 파일 추가 |
| 새 아트와 최적화 폰트 | 홈/구단 이미지 각 데스크톱·모바일 WebP 4개, WOFF2 폰트 2개 모두 복사 및 실제 형식 확인. `node scripts/verify-release-assets.mjs` 통과 |
| 개발 토큰 제외 | 의도적으로 넣은 비밀 아닌 검증용 개발 bearer marker와 기본 개발 bearer 문자열이 생산 모드 번들에 없음. 기존 알려진 실제 API 호스트명도 없음. 합성 HTTPS API/auth 주소만 포함됨. 전체 Git 이력/모든 비밀 스캔을 의미하지 않음 |
| 생성된 Capacitor 설정 | appId `kr.againplayball.app`, 이름 `다시플레이볼`, webDir `dist`, Android WebView scheme `https`, mixed content `false`, 원격 개발 서버 URL 미설정 |
| 원본 AndroidManifest | 자동 백업 `false`, FileProvider `exported=false`, 선언 권한 INTERNET. 런처 Activity는 정상적인 `exported=true`. **병합 manifest/APK 권한 또는 실기기 WebView 검증은 미실행** |
| APK | 생성·서명·설치 없음 |

증거는 `web-build.log`, `cap-sync.log`, `sync-verification.json` (파일별 해시/크기)이다. 생성된 복사본의 native assets나 합성 빌드는 Git 변경 또는 배포 파일에 포함하지 않는다.

## 실제 APK 빌드를 막는 환경 조건

| 필요 항목 | Dot 클라우드에서 확인 |
| --- | --- |
| Java **JDK 21+** | OpenJDK 21 런타임 `java`만 있음. 컴파일러 `javac` 없음, `JAVA_HOME` 미설정 |
| Android SDK Platform 36 | SDK 및 `android.jar` 없음, `ANDROID_HOME`/`ANDROID_SDK_ROOT` 미설정 |
| SDK build-tools 및 platform-tools | `sdkmanager`, `adb` 없음 |
| Gradle | 저장소에 wrapper JAR 및 8.14.3 배포 URL은 있음. 로컬 Gradle 및 캐시된 8.14.3 배포본은 없음 |
| 실기기 또는 에뮬레이터 | 연결 및 실행 확인 불가 |

저장소는 Capacitor 8.7.2, AGP 8.13.0, Gradle wrapper 8.14.3, `minSdk=24`, `compileSdk=targetSdk=36`이다. 생성된 Capacitor Gradle 소스의 `sourceCompatibility`/`targetCompatibility`가 Java 21이므로 JDK 21이 필요하다. AGP 8.13의 공식 호환표의 최소 Gradle은 8.13, 기본 SDK Build Tools는 35.0.0으로 현재 wrapper/SDK 36과 맞는다. SDK 36 및 Java 컴파일러 등의 대규모 다운로드나 라이선스 승인 없이 native build를 시도하지 않았다.

**POSIX 빌드 장애:** Git에 `apps/web/android/gradlew`가 100644로 기록되어 있지만 `scripts/build-android.mjs`는 Linux/macOS에서 `./gradlew`를 실행한다. `gradlew-executable.patch`는 해당 파일 모드만 100755로 바꾸며, 격리 복사본에서 `chmod +x` 및 `test -x` 확인 완료. Windows의 `gradlew.bat`에는 영향이 없다. 본 검사에서 wrapper 실행/다운로드는 하지 않았다.

## 사용자 PC에서 실제 빌드/설치할 때

1. Android Studio SDK Manager 또는 명령줄 도구로 Android SDK Platform 36, Build Tools 35.0.0(이 AGP 기본), Platform Tools 및 SDK Command-line Tools를 설치한다. 필요한 SDK 라이선스는 사용자 본인이 확인한다. JDK 21 또는 Android Studio 동봉 JDK/JBR의 Java 21 컴파일러를 준비한다. Gradle은 저장소 wrapper의 8.14.3을 사용하며 첫 실행에서 의존성을 내려받을 수 있다. 버전 임의 갱신이나 호환성 우회는 하지 않는다.
2. 프로젝트 루트에서 Node 24, `java -version`, `javac -version`, `adb version`을 확인한다. `JAVA_HOME`을 JDK 경로, `ANDROID_HOME`을 SDK 경로로 설정하고 platform-tools를 PATH에 추가한다. 아래 경로는 예시이므로 실제 설치 경로로 바꾼다.

### Windows PowerShell

```powershell
$env:JAVA_HOME = 'C:\path\to\jdk-21'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
java -version
javac -version
adb version
# Android Studio SDK Manager를 이용해도 됨. CLI가 설치되어 있는 경우:
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat" "platform-tools" "platforms;android-36" "build-tools;35.0.0"
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat" --licenses
npm ci
npm run verify:android
node --test scripts/assert-android-api-base.test.mjs
```

### Linux/macOS

```sh
# 실제 JDK/SDK 설치 경로 지정 (.nvmrc의 Node 24 사용)
export JAVA_HOME=/path/to/jdk-21
export ANDROID_HOME=/path/to/android-sdk
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
java -version; javac -version; adb version
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "platforms;android-36" "build-tools;35.0.0"
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses
chmod +x apps/web/android/gradlew  # 모드 수정 반영 전 체크아웃에만 필요
npm ci
npm run verify:android
node --test scripts/assert-android-api-base.test.mjs
```

3. **사용 승인된 스테이징 또는 운영 HTTPS API와 Managed Auth 주소가 확보된 다음** 실제 테스트 APK를 빌드한다. URL은 클라이언트에 포함되므로 키·비밀번호·DB 접속 정보·토큰을 `VITE_*`에 넣지 않는다. 로컬/사설 주소나 개발 bearer를 Android 빌드에 사용하지 않는다. 합성 `.invalid` 주소는 본 static smoke만 위한 것으로 실제 설치/배포에 쓰지 않는다.

```powershell
# PowerShell 예시. 실제 승인된 주소로 교체하기 전에는 실행하지 않는다.
$env:VITE_API_BASE = 'https://approved-api.example.invalid'
$env:VITE_AUTH_BASE = 'https://approved-auth.example.invalid/auth'
Remove-Item Env:VITE_DEV_TOKEN -ErrorAction SilentlyContinue
npm run build:android
```

```sh
# POSIX 예시. 실제 승인된 주소로 교체하기 전에는 실행하지 않는다.
export VITE_API_BASE='https://approved-api.example.invalid'
export VITE_AUTH_BASE='https://approved-auth.example.invalid/auth'
unset VITE_DEV_TOKEN
npm run build:android
```

4. 정상 종료 후 `apps/web/android/app/build/outputs/apk/debug/app-debug.apk` 파일이 실제로 있는지 확인한다. Android SDK의 `apkanalyzer manifest application-id ...` 및 `manifest print ...`, Build Tools의 `apksigner verify --print-certs ...` 등으로 APK 패키지/병합 manifest 및 서명을 검사한다. 실제 허가된 시험 기기가 연결된 경우에만 `adb devices` 확인 후 디버그 APK를 설치하고 로그인·저장·이어하기·오프라인/네트워크 복구·화면 확대를 시험한다. 기존 설치본과 서명 충돌 시 임의 삭제/재설치를 하지 않는다. 릴리스용 서명키 관리·versionCode 증가·릴리스 산출물·배포 권한은 별도 승인/검증 대상이다.

참고: [Capacitor 8 Android 구성](https://capacitorjs.com/docs/v8/android), [Capacitor 8 업그레이드](https://capacitorjs.com/docs/v8/updating/8-0), [AGP 8.13 호환표](https://developer.android.com/build/releases/agp-8-13-0-release-notes), [Android SDK 설치](https://developer.android.com/tools/sdkmanager). SDK Manager는 Android Studio에서도 사용할 수 있다.
