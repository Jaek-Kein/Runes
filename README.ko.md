# ![Runes](docs/media/runes-banner.png)

[English](README.md) · **한국어**

Runes는 코딩 에이전트와 함께 JavaScript·TypeScript 앱을 만드는 사람을 위한 로컬 작업공간입니다. 버튼을 눌렀을 때 어떤 함수로 이어지는지 지도에서 따라가고, 바꾸고 싶은 연결을 그려 같은 프로젝트에서 작업 중인 Codex 대화로 보낼 수 있습니다.

[Codex에 Runes 설치하기](#codex에-runes-설치하기) · [Windows 독립 앱 열기](#첫-번째-흐름-열기)

## Aftertone 시연

샘플은 재생되는데 곡 제목이 보이지 않습니다. 재생 버튼에서 시작해 Runes로 코드를 따라가고, 제목을 표시할 자리를 그래프에 그려 Codex에 전달합니다. 버튼을 다시 누르면 신스 소리와 함께 **저녁의 파형**이 뜹니다.

**1분 03초**부터는 같은 예제가 Codex용 Runes 사이드 패널로 이어집니다. 화살표를 눌러 `showTrack()` 호출 위치를 확인하고, 빈 곳을 두 번 눌러 만든 `hasTrackTitle` 카드를 그 화살표에 끼운 뒤 변경 제안을 채팅으로 보냅니다.

https://github.com/user-attachments/assets/29b5ced1-caf6-46a7-a7d4-ea6a4c7f0c6c

[한국어 MP4](docs/media/runes-aftertone-demo.mp4) · [English demo](README.md#watch-the-aftertone-demo) · [Aftertone 예제 열기](examples/aftertone)

<details>
<summary>인계 장면은 어떻게 촬영했나요?</summary>

첫 제안은 실제 Codex 큐를 통해 로컬 모의 모델을 연결한 시연용 대화로 보냈습니다. 편집 장면에서는 예제 소스 두 곳을 바꾸는 과정을 재현했고, 뷰어가 저장된 파일을 읽어 결과를 검증했습니다. 마지막 장면은 설치된 Runes 플러그인으로 완성된 예제의 복사본을 열어 촬영했습니다. 촬영용 호스트가 채팅 메시지를 받아 실제 전송된 JSON에서 삭제할 연결을 보여줍니다.

</details>

## Codex에 Runes 설치하기

**1. Codex를 준비합니다.** 데스크톱 앱을 설치하고 로그인합니다. Node.js 22 이상과 npm을 설치한 뒤, 터미널에서 아래 명령으로 Codex CLI를 설치하거나 업데이트합니다. 두 번째 명령에서 플러그인 도움말이 보이면 준비된 상태입니다. [데스크톱 설치 안내](https://developers.openai.com/codex/app/) · [Codex CLI 설치 안내](https://github.com/openai/codex#installing-and-running-codex-cli)

```sh
npm install -g @openai/codex
codex plugin --help
```

**2. Codex를 사용할 컴퓨터에서 플러그인을 빌드합니다.** 패키지에 운영체제용 뷰어가 포함되므로 Git, 안정 버전 Rust와 Cargo, 네이티브 링커가 필요합니다. Windows에서는 MSVC용 Rust와 Visual Studio Build Tools의 **C++를 사용한 데스크톱 개발**을 설치하세요. 이미 저장소를 받았다면 저장소 루트에서 npm 명령 세 줄만 실행하면 됩니다.

```sh
git clone --depth 1 https://github.com/Jaek-Kein/Runes.git
cd Runes
npm ci
npm run build:viewer
npm run build:codex-plugin
```

**3. 플러그인을 설치하고 확인합니다.** 같은 폴더에서 빌드한 로컬 마켓플레이스를 등록하고 Runes를 설치합니다. 마지막 명령에서 `runes@runes-local`의 상태가 `installed, enabled`이면 설치가 끝났습니다.

```sh
codex plugin marketplace add ./dist/codex-marketplace
codex plugin add runes@runes-local
codex plugin list --marketplace runes-local
```

**4. 대화 오른쪽에 지도를 엽니다.** 설치할 때 Codex가 열려 있었다면 완전히 종료한 뒤 다시 실행하세요. 이 저장소를 프로젝트로 열고 “`examples/gyeop-press`의 Runes 지도를 이 대화 오른쪽에 열어줘”라고 요청합니다. 오른쪽 패널에서 `renderPoster`와 `drawPlate` 사이의 화살표를 누르면 호출이 일어난 소스 줄이 보입니다.

## 첫 번째 흐름 열기

**Windows x64에서 열기.** 최신 실행 파일을 내려받아 더블 클릭한 뒤 **Open project folder**를 선택합니다. 시연을 따라 하려면 같은 릴리스의 **Source code (zip)**을 풀고 그 안의 `examples\aftertone` 폴더를 엽니다. 앱은 시스템의 WebView2 런타임을 사용합니다. [Runes.exe 다운로드](https://github.com/Jaek-Kein/Runes/releases/latest/download/Runes.exe) · [GitHub 릴리스](https://github.com/Jaek-Kein/Runes/releases)

1. **Flow map**에서 `preview` 기능을 선택합니다. `startPreview`에서 `playTone`으로 이어지는 화살표를 누르면 호출이 일어나는 코드가 보입니다.
2. 내 프로젝트 폴더를 열고 **File → Install agent skill**을 선택합니다. 실행 파일 하나에 Rust 뷰어, 분석기와 Node.js 런타임, `$runes-markers` 스킬이 들어 있습니다.
3. 같은 프로젝트에서 Codex 대화를 열고 설치된 훅을 한 번 검토합니다. 에이전트에게 `$runes-markers`로 기능의 시작점과 거기서 호출하는 함수에 마커를 달아 달라고 요청합니다.
4. Runes로 돌아와 **New proposal**을 누르고 원하는 변경을 추가해 저장합니다. 저장한 제안을 열어 **Send to Codex**를 누릅니다. 대화 후보가 여러 개면 직접 고를 수 있습니다. 작업 중인 대화는 현재 턴이 끝난 뒤 제안을 받습니다. 자동 인계에는 `queue`를 지원하는 로컬 Codex CLI가 필요합니다. [데스크톱과 인계 사용법](docs/workspace.md#send-a-proposal-to-codex)

`main` 푸시가 분석기·뷰어·데스크톱 테스트를 모두 통과하면 CI가 `v0.1.0+build.42`와 같은 태그로 `Runes.exe`를 배포합니다. 기준 버전은 `desktop/tauri.conf.json`에서 가져오고, 빌드 번호에는 GitHub Actions 실행 번호를 사용합니다. 릴리스 노트에는 커밋 이력에서 가장 가까운 이전 `main` 릴리스 이후 직접 푸시하거나 풀 리퀘스트로 병합한 변경이 담깁니다.

<details>
<summary>소스에서 Windows 실행 파일 빌드하기</summary>

공식 x64 Node.js 22 이상, MSVC 대상의 안정 버전 Rust, Visual Studio C++ Build Tools를 설치한 뒤 저장소에서 실행합니다.

```powershell
npm ci
npm run desktop:build
.\dist\desktop\Runes.exe examples\aftertone
```

</details>

**터미널에서 살펴보기.** Node.js 22 이상을 설치한 뒤 저장소에서 다음 명령을 실행하면, 같은 예제의 연결과 근거가 되는 코드 위치를 볼 수 있습니다.

```sh
npm ci
npm run build
node dist/cli.js validate examples/aftertone --strict
node dist/cli.js graph examples/aftertone --feature preview --format text
```

브라우저에서 지도를 열려면 안정 버전 Rust, Cargo, 시스템 링커를 설치합니다. `npm run build:viewer`와 `node dist/cli.js serve examples/aftertone --port 0`을 차례로 실행하고 출력된 주소를 엽니다. [브라우저 뷰어 사용법](docs/workspace.md#run-the-browser-viewer-from-a-checkout)

## Codex에서 로컬 플러그인 써보기

Codex 데스크톱 대화에서 “이 프로젝트의 Runes 지도를 대화 오른쪽에 열어줘”라고 요청하면 오른쪽 패널에서 흐름 지도와 소스를 볼 수 있습니다. 대화의 패널 탭 메뉴에서 **Runes**를 선택하고 프로젝트 폴더를 입력해도 됩니다. 파일을 수정한 후에는 **열기 / 새로고침**을 누르세요. 왼쪽 사이드바에서는 [Runes 독립 화면](codex://plugins/runes@runes-local/app/open_map)을 열 수 있습니다.

카드를 선택하고 **카드 삭제**를 누르면 선언과 관련 연결의 삭제를 제안합니다. 화살표를 선택하고 **연결 끊기**를 누르면 해당 위치의 연결만 삭제하도록 제안합니다. 두 동작 모두 캔버스에서 Delete 또는 Backspace로 실행할 수 있습니다. 미리보기를 확인한 뒤 **채팅으로 보내기**를 누르세요.

## 지도에 표시되는 관계

에이전트가 기능을 고칠 때마다 같은 프로젝트를 처음부터 다시 익히는 기분이 들 때가 있습니다. Runes에서는 “재생을 누르면 무슨 일이 일어나지?”라는 질문에서 시작해 거기에 관여하는 호출만 따라갈 수 있습니다. 코딩 에이전트는 기능을 수정하면서 코드에 붙은 마커도 함께 관리합니다.

마커에는 선언의 역할과 고유 ID를 적습니다. 시연에서 곡 제목을 표시하는 함수가 아래 예입니다. 함수 이름을 바꾸거나 파일을 옮겨도 ID는 유지합니다.

```js
// # £showTrack.func id=preview.show-track feature=preview
function showTrack() {
  document.querySelector("#track-title").textContent = nowPlaying.dataset.track;
  nowPlaying.hidden = false;
}
```

| 지도에 보이는 상태 | 확인할 수 있는 내용 |
| --- | --- |
| **Verified · 확인됨** | `showTrack()` 호출이 실제 선언으로 연결됩니다. 화살표를 누르면 해당 소스 줄이 보입니다. |
| **Inferred · 추론됨** | 로그인 예제에서 인라인 JSX 콜백이 핸들러로 이어집니다. 검사 패널에 추론한 연결임이 표시됩니다. |
| **Proposed · 제안됨** | 지도에 그린 연결은 코드가 충족해야 할 조건으로 저장됩니다. 에이전트가 구현을 제출하면 조건별 결과를 보고 수락하거나 수정을 요청합니다. |

Rust 뷰어는 프로젝트 파일이 바뀌면 지도를 갱신합니다. 소스 검증은 코드의 정적 구조를 확인하고, 실제 사용자 동작은 애플리케이션 테스트로 확인합니다.

## 프로젝트 현황과 문서

버그 제보, 문서 수정, 코드 기여를 환영합니다. 개발 환경을 준비하는 방법과 테스트·풀 리퀘스트 절차는 [기여 가이드](CONTRIBUTING.ko.md)에 정리했습니다.

Runes는 실험 단계입니다. 로컬 작업공간에는 **V1** 마커, **V2** 흐름 시각화, **V3** 그래프에서 변경 제안, **V4** 같은 체크아웃의 에이전트에게 인계하고 결과를 검토하는 기능이 구현돼 있습니다.

Runes 코드와 에이전트 스킬은 MIT 라이선스로 배포합니다. 외부 구성 요소에는 각 프로젝트의 라이선스가 적용됩니다. [MIT 라이선스](LICENSE) · [데스크톱 배포본의 라이선스 고지](docs/workspace.md#license-notices)

- [마커와 CLI 사용법](docs/marker-system.md) · [마커 명세](.agents/skills/runes-markers/references/marker-spec.md) · [에이전트 스킬](.agents/skills/runes-markers/SKILL.md)
- [작업공간과 제안·검토](docs/workspace.md) · [전체 로드맵과 릴리스 준비 항목](docs/roadmap.md)
- [직접 재생할 수 있는 Aftertone 예제](examples/aftertone) · [소스 분석용 로그인 예제](examples/login)
