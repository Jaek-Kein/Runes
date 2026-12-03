# Runes에 기여하기

[English](CONTRIBUTING.md) · **한국어**

첫 기여로는 그래프에 연결이 빠지는 상황을 재현하는 짧은 JS·TS 예제가 좋습니다. 문서를 고치거나, 진단 메시지를 다듬거나, 뷰어에서 어느 단계가 헷갈렸는지 알려주셔도 좋습니다. Aftertone 예제에서 실제 코드와 그래프가 어떻게 이어지는지 확인할 수 있습니다. [예제 열기](examples/aftertone) · [프로젝트 소개](README.ko.md)

## 문제 제보

먼저 같은 문제가 등록되어 있는지 찾아보세요. 새 이슈에는 시도한 작업, 기대한 결과, 실제 결과를 적고 릴리스 태그 또는 커밋, 운영체제, 사용한 도구(CLI·브라우저 뷰어·데스크톱 앱)를 알려주세요. [GitHub 이슈](https://github.com/Jaek-Kein/Runes/issues)

- 그래프 문제라면 재현에 필요한 최소한의 코드와 마커, 실행한 명령이나 클릭 순서, 예상한 노드·연결과 실제로 표시된 노드·연결을 함께 적어주세요.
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
| Windows 데스크톱 (`desktop/`) | 공식 Windows x64 Node.js 22 이상, MSVC 대상의 안정 버전 Rust와 Visual Studio C++ Build Tools를 사용합니다. 패키징 단계에서는 공식 Node 체크섬과 라이선스를 내려받습니다. `npm run desktop:build`에 이어 `npm run test:desktop`을 실행하세요. WebView2가 설치된 환경에서 `dist\desktop\Runes.exe`로 실제 창을 열 수 있습니다. |

## 마커 관리

마커는 이름 있는 선언 바로 앞에 둡니다. 선언을 옮기거나 이름을 바꿀 때는 명시적 ID를 유지하고, 마커에 적힌 심볼 이름을 코드에 맞추세요. 새 선언에는 새 ID를 부여합니다. 설정에 포함된 프로젝트 전체를 엄격 모드로 검증하고, 그래프와 실제 기능 동작을 각각 확인하세요. [마커 사용법](docs/marker-system.md) · [마커 명세](.agents/skills/runes-markers/references/marker-spec.md) · [작업공간 안내](docs/workspace.md)

## 풀 리퀘스트 열기

`main`을 대상으로 풀 리퀘스트를 열고 사용자가 보게 될 변화, 관련 이슈, 실행한 검증을 적어주세요. 그래프를 고쳤다면 달라진 연결의 수정 전후 출력을 짧게 붙이면 검토하기 쉽습니다. 뷰어를 수정했다면 데모 프로젝트 화면으로 바뀐 동작을 보여줄 수 있습니다. [풀 리퀘스트](https://github.com/Jaek-Kein/Runes/pulls)

Runes 자체 코드와 에이전트 스킬에는 MIT 라이선스가 적용됩니다. 외부 구성 요소는 각 프로젝트의 라이선스를 따릅니다. [MIT 라이선스](LICENSE) · [데스크톱 배포본의 라이선스 고지](docs/workspace.md#license-notices)
