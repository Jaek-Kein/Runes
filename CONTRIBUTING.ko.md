# Runes에 기여하기

[English](CONTRIBUTING.md) · **한국어**

첫 기여로는 그래프에 연결이 빠지는 상황을 재현하는 짧은 JS·TS 예제가 좋습니다. 문서를 고치거나, 진단 메시지를 다듬거나, 뷰어에서 어느 단계가 헷갈렸는지 알려주셔도 좋습니다. Aftertone 예제에서 실제 코드와 그래프가 어떻게 이어지는지 확인할 수 있습니다. [예제 열기](examples/aftertone) · [프로젝트 소개](README.ko.md)

## 문제 제보

먼저 같은 문제가 등록되어 있는지 찾아보세요. 새 이슈에는 시도한 작업, 기대한 결과, 실제 결과를 적고 릴리스 태그 또는 커밋, 운영체제, 문제가 발생한 곳(CLI, 브라우저 뷰어, Runes 데스크톱 앱, Codex 안의 Runes 패널)을 알려주세요. [GitHub 이슈](https://github.com/Jaek-Kein/Runes/issues)

- 그래프 문제라면 재현에 필요한 최소한의 코드와 마커, 실행한 명령이나 클릭 순서, 예상한 노드·연결과 실제로 표시된 노드·연결을 함께 적어주세요.
- 패널 문제라면 `codex plugin list --marketplace runes-local`에 표시된 플러그인 버전을 적어주세요. 같은 함수 사이에 화살표가 두 개 있다면 선택한 화살표의 소스 줄과 열도 알려주세요.
- Codex 인계 문제라면 대화 검색, 전송, 에이전트의 인수 중 어디서 멈췄는지 적어주세요. 보통 화면에 표시된 상태와 민감한 부분을 가린 오류 메시지만으로도 조사할 수 있습니다. 공개용 예제에는 임시 프로젝트와 가상의 식별자를 사용하세요. 스크린샷과 로그를 올리기 전에 비공개 대화 내용, 대화 ID, 내부 파일 경로, 인증 정보와 Codex 프로필 파일을 제외해 주세요.

## 개발과 테스트

Node.js 22 이상을 설치한 뒤 Runes 저장소 최상위 폴더에서 실행하세요.

```sh
npm ci
npm test
node dist/cli.js graph examples/aftertone --feature preview --format text
```

`npm test`는 TypeScript CLI를 빌드하고 Node 테스트를 실행합니다. 수정한 부분에 맞춰 다음 항목을 확인하세요.

| 수정한 부분 | 확인 방법 |
| --- | --- |
| 분석기 또는 CLI (`src/`) | `npm run validate:example`로 로그인 분석 예제를 검증합니다. 다른 예제를 수정했다면 `node dist/cli.js validate <project-root> --strict`의 경로에 해당 폴더를 지정합니다. |
| 브라우저 뷰어 (`web/`, `viewer/`) | 안정 버전 Rust, Cargo와 시스템 링커를 설치합니다. `npm run test:viewer`로 화면 파일을 포함한 Rust 서버를 다시 빌드하고 테스트합니다. `node dist/cli.js serve examples/aftertone --port 0`을 실행한 뒤 출력된 주소에서 바뀐 동작을 확인하세요. |
| Codex 패널과 제안 전송 (`codex-plugin/`, 공통 UI는 `web/`) | `npm run build:viewer`로 네이티브 뷰어를 빌드한 뒤 `npm run test:codex-plugin`을 실행합니다. 플러그인을 패키징하고 MCP 앱 진입점, 선택한 프로젝트 범위, 채팅으로 보내는 제안 JSON을 검증합니다. |
| Windows 데스크톱 (`desktop/`) | 공식 Windows x64 Node.js 22 이상, MSVC 대상의 안정 버전 Rust와 Visual Studio C++ Build Tools를 사용합니다. 패키징 단계에서는 공식 Node 체크섬과 라이선스를 내려받습니다. `npm run desktop:build`에 이어 `npm run test:desktop`을 실행하세요. WebView2가 설치된 환경에서 `dist\desktop\Runes.exe`로 실제 창을 열 수 있습니다. |

### 수정한 패널을 Codex에서 확인하기

캔버스 조작과 MCP 서버 코드는 `codex-plugin/sidebar/`에 있습니다. 채팅으로 보내는 메시지 형식은 이 폴더의 `proposal-message.mjs`에서, 제안에 저장하는 변경 사항과 소스 검증은 `src/proposals.ts`에서 수정합니다. 패키징 스크립트를 실행하면 설치용 마켓플레이스가 `dist/codex-marketplace/`에 생성됩니다. [패널 소스](codex-plugin/sidebar) · [패키징 스크립트](scripts/build-codex-plugin.mjs) · [플러그인 통합 테스트](test/integration/codex-plugin.test.mjs)

변경한 플러그인을 설치하고 테스트용 대화에서 `examples/aftertone`의 복사본을 열면, 아래 흐름을 직접 확인할 수 있습니다. [Codex에 Runes 설치하기](README.ko.md#codex에-runes-설치하기) · [패널 시연 영상 · 1분 03초부터](README.ko.md#aftertone-시연)

1. `startPreview → showTrack` 화살표를 선택합니다. 상세 패널에서 `preview.js`의 `showTrack();` 호출 줄이 보여야 합니다.
2. 캔버스의 빈 곳을 두 번 눌러 `hasTrackTitle`을 입력하고 Enter로 저장합니다. 카드를 화살표에 놓았을 때 미리보기에서 두 함수가 새 카드를 거쳐 연결되고, `playTone`으로 가는 화살표도 그대로 보이는지 확인하세요.
3. 제안을 테스트 대화로 보냅니다. JSON의 `removedEdges`에는 원래 호출 위치가, `addedEdges`에는 새 카드를 거치는 두 연결이 담겨야 합니다.

## 마커 관리

마커는 이름 있는 선언 바로 앞에 둡니다. 선언을 옮기거나 이름을 바꿀 때는 명시적 ID를 유지하고, 마커에 적힌 심볼 이름을 코드에 맞추세요. 새 선언에는 새 ID를 부여합니다. 설정에 포함된 프로젝트 전체를 엄격 모드로 검증하고, 그래프와 실제 기능 동작을 각각 확인하세요. [마커 사용법](docs/marker-system.md) · [마커 명세](.agents/skills/runes-markers/references/marker-spec.md) · [작업공간 안내](docs/workspace.md)

## 풀 리퀘스트 열기

`main`을 대상으로 풀 리퀘스트를 열고 사용자가 보게 될 변화, 관련 이슈, 실행한 검증을 적어주세요. 그래프를 고쳤다면 달라진 연결의 수정 전후 출력을 짧게 붙이면 검토하기 쉽습니다. 뷰어를 수정했다면 데모 프로젝트 화면으로 바뀐 동작을 보여줄 수 있습니다. [풀 리퀘스트](https://github.com/Jaek-Kein/Runes/pulls)

Aftertone 영상을 수정했다면 `docs/media/`의 해당 언어 MP4와 README에 삽입된 영상 첨부 링크를 함께 갱신하세요. README에서 영상을 재생하고 패널 장면으로 이동해 본문에 적힌 시작 시간이 맞는지 확인하세요. [한국어 시연](README.ko.md#aftertone-시연) · [영어 시연](README.md#watch-the-aftertone-demo)

Runes 자체 코드와 에이전트 스킬에는 MIT 라이선스가 적용됩니다. 외부 구성 요소는 각 프로젝트의 라이선스를 따릅니다. [MIT 라이선스](LICENSE) · [데스크톱 배포본의 라이선스 고지](docs/workspace.md#license-notices)
