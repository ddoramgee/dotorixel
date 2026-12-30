# 참고 레이어 저장 실패로 기존 다시 실행 기록이 사라짐

> [WEB-014](../../../issues/WEB-014-reference-redo.md)에서 해결되어 [#408](https://github.com/ddoramgee/dotorixel/pull/408)에 병합됐다. 아래 관찰과 수정 제안은 모두 병합 전 기준이다.

웹 1.3 SHARED-003 / WEB-013 후속 조사. 로컬 main `891ed0e`에서 신규 추가와 교체 모두 재현했다. 취소해 둔 두 획이 사라지고 실패한 PNG가 다시 실행 한 단계로 남았다. 사용자가 다시 실행하면 그 PNG가 실제로 적용되고 저장된다. 이력을 건드리지 않으면 기존 픽셀과 참고 이미지가 유지된다.

## 관찰

Chromium 145.0.7632.6에서 조건마다 별도 컨텍스트를 사용했다. 16×16 문서의 첫 줄에 위치와 색이 다른 연필 점 A, B, C, D를 각 한 획씩 그렸다. C와 D를 취소해 AB를 저장했다. 첫 번째 탭에는 별도 점 하나를 저장하고 두 번째 탭에서만 실험했다. 교체 조건은 2×2 old.png를 (3, 4), 배율 2, 회전 0에 배치한 다음 픽셀 레이어를 선택하고 그렸다. 새 3×2 new.png의 배치는 (6.5, 7), 배율 1, 회전 0이었다.

표의 기본 상태는 신규 조건에서 참고 없음, 교체 조건에서 old.png다. +는 new.png가 있는 상태다. 각 이력 조작 직후 flush를 기다리고 메모리와 IndexedDB를 읽었다.

| mode | 조건 | 가져오기 처리 후 | 다시 실행 3회 | 이어서 취소 3회 | 다시 실행 3회 | 이력 조작 없이 별도 재열기 |
| --- | --- | --- | --- | --- | --- | --- |
| -1 | 가져오기 없음 | AB | ABC, ABCD, ABCD | ABC, AB, A | AB, ABC, ABCD | AB |
| 0 | 성공 | AB+ | AB+, AB+, AB+ | AB, A, 빈 화면 | A, AB, AB+ | AB+ |
| 1 | 첫 저장 중단 | AB | AB+, AB+, AB+ | AB, A, 빈 화면 | A, AB, AB+ | AB |
| 2 | 후속 저장도 중단 | AB | AB+, AB+, AB+ | AB, A, 빈 화면 | A, AB, AB+ | AB |

- 첫 저장 요청 시 메모리에는 이미 새 참고가 있고 canRedo는 false였다. 중단 직후 DB는 수정 시각까지 직전 저장본과 같았다. 자동 취소 뒤 후속 저장 요청 시 메모리는 AB와 원래 참고 상태로 돌아왔고 canRedo는 true였다. PNG 바이트, 디코딩한 RGBA, 레이어 ID와 배치까지 비교했다.
- 1회 중단에서는 후속 저장이 완료돼 대상 문서의 updatedAt이 증가했다. 저장 문제 콜백은 unknown에서 null로 돌아갔다. 처리 후 저장 경고 배너는 없고 new.png를 저장할 수 없다는 토스트가 남았다. 이후 첫 다시 실행으로 실패했던 바로 그 레이어 ID와 PNG가 DB에도 기록됐다.
- 연속 중단에서는 DB가 두 번 다 유지됐다. 토스트와 자동 저장 경고가 함께 나타났고 unknown이 유지됐다. Retry save 버튼으로 기존 상태를 저장하면 수정 시각이 증가하고 경고가 사라졌다. 표의 이력 조작과 별도 재열기는 이 재시도 뒤 수행했다.
- 두 조건에서 기존 redo가 없는 ABCD도 1회 중단했다. 다시 실행하면 ABCD+가 됐다. 다른 탭의 픽셀, 문서 ID, 저장 시각, 탭 순서와 활성 인덱스가 유지됐다. 별도 재열기에서는 모든 조건에서 대상 탭의 undo와 redo가 비어 있었다. 재열기는 저장 내용만 검증한다.

## 원인 해석과 수정 제안

[페이지](https://github.com/ddoramgee/dotorixel/blob/38061706572546308e67ca3d819a17810df38008/src/routes/editor/+page.svelte#L460)가 setReferenceLayer를 호출한 뒤 flush를 기다린다. [탭 변경](https://github.com/ddoramgee/dotorixel/blob/38061706572546308e67ca3d819a17810df38008/src/lib/canvas/editor-session/tab-state.svelte.ts#L887)은 [저널](https://github.com/ddoramgee/dotorixel/blob/38061706572546308e67ca3d819a17810df38008/src/lib/canvas/editor-session/document-change-journal.svelte.ts#L186)의 begin_edit와 end_edit 사이에서 적용된다. 변경된 문서는 [DocumentHistory](https://github.com/ddoramgee/dotorixel/blob/38061706572546308e67ca3d819a17810df38008/crates/core/src/history.rs#L293)를 통해 [end_edit](https://github.com/ddoramgee/dotorixel/blob/38061706572546308e67ca3d819a17810df38008/crates/core/src/history.rs#L125)에서 [push](https://github.com/ddoramgee/dotorixel/blob/38061706572546308e67ca3d819a17810df38008/crates/core/src/history.rs#L65)로 이어져 redo.clear()를 실행한다. 첫 저장보다 앞선다. 실패 시 페이지의 일반 undo는 [현재 문서를 redo에 쌓고](https://github.com/ddoramgee/dotorixel/blob/38061706572546308e67ca3d819a17810df38008/crates/core/src/history.rs#L84) 직전 문서를 복원한다. 이어지는 flush는 이력 분기를 복구할 수 없다. [자동 저장](https://github.com/ddoramgee/dotorixel/blob/38061706572546308e67ca3d819a17810df38008/src/lib/session/auto-save.ts#L191)은 실패한 문서를 보류하고 다음 성공 때 오류를 해제한다. 이 경로는 코드와 전후 상태로 추적했다. Rust 내부 호출 횟수를 계측하지 않았다.

최소 수정 방향은 참고 가져오기 한 건의 이력 확정을 저장 성공까지 미루는 것이다. 예를 들어 대상 탭의 문서와 참고 Blob을 임시로 준비하고 저장 성공 시에만 기존 변경을 한 번 확정한다. 실패 시 임시 상태를 버리고 기존 이력과 미저장 변경을 보존한다. 일반 undo 후 redo를 비우면 이전 C와 D를 복구할 수 없다. 저장 중 같은 탭의 편집과 자동 저장이 끼어들 때 다른 편집을 덮지 않도록 순서도 보장해야 한다.

회귀 기준은 실패한 두 행의 이력 왕복이 가져오기 없음 행과 정확히 일치하고, 기존 redo가 없으면 계속 비어 있는 것이다. 실패한 PNG가 어떤 다시 실행이나 재시도에도 저장되지 않아야 한다. 성공 시에만 한 단계가 추가되고 기존 분기가 사라져야 한다. 연속 실패 경고와 재시도, 다른 탭 보존, 별도 재열기까지 유지한다. 이력 한도에서 오래된 항목이 밀리는 경우와 저장 중 추가 편집은 후속 검증 대상이다.

## 재현과 범위

의존성, wasm-pack, Playwright Chromium이 설치된 별도 워크트리 루트에서 실행한다. 마지막 명령만 실행하면 [보관 원자료](raw.json)를 검증한다. 검증기는 수정 전 결함을 포함한 관찰을 고정하므로 수정 뒤에는 위 회귀 기준에 맞춰 기대값을 바꿔야 한다.

```sh
# 통합 사본의 루트에서 #407 소스와 조사 도구만 임시 폴더에 준비한다.
study=$(mktemp -d) || exit 1
git archive 38061706572546308e67ca3d819a17810df38008 | tar -x -C "$study"
mkdir -p "$study/docs/research"
cp -R docs/research/reference-redo "$study/docs/research/"
ln -s "$PWD/node_modules" "$study/node_modules"
cd "$study" || exit 1
node_modules/.bin/svelte-kit sync
bun run build
node docs/research/reference-redo/run.mjs
node docs/research/reference-redo/check.mjs
```

[실행기](run.mjs)는 네트워크 요청을 로컬 build 또는 빈 응답으로 처리한다. 브라우저에 전달하는 JS에서만 세션 객체와 저장 문제 콜백을 관찰하도록 삽입한다. 이 정규식은 기준 빌드에 의존한다. 탭 API로 그리기와 이력 조작을 하고 참고 전용 파일 입력에 PNG를 전달해 페이지의 실제 변경·저장·실패 처리를 실행한다. 파일 선택 창과 교체 확인 대화상자는 생략했다. 공유 셀, 저장 방식 또는 제품 소스 패치는 적용하지 않았다.

[관찰 코드](probe.js)는 7a98679의 commit 중단 방식을 참고했다. 사전 저장을 마친 뒤 documents를 포함하는 쓰기 트랜잭션의 명시적 commit에서만 정해진 횟수만큼 abort한다. transactions의 tabs는 commit 호출 시점의 메모리다. db는 해당 트랜잭션 뒤, 다음 쓰기 앞에 읽기를 예약한 결과다. after는 페이지의 후속 처리까지 끝난 시점이다. 실제 용량 고갈이나 QuotaExceededError, 저장 지연 중 동시 편집, 다른 브라우저나 Apple은 검증하지 않았다.

[검증기](check.mjs)는 신규·교체 각각 4조건 × 이력 조작 또는 독립 재열기, 기존 redo 없음 1건씩 총 18건을 확인한다. pixels는 0이 아닌 픽셀의 인덱스와 RGBA다. DB에는 원본 PNG가 있고 디코딩한 RGBA는 메모리에서 비교한다.
