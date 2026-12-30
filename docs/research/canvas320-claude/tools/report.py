"""Summarize raw timing files. usage: report.py <dir with time-*.json[.gz] and verify-*.json[.gz]>"""
import gzip
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

TOOLS = ['pencil', 'eraser', 'line', 'rectangle', 'ellipse']
KO = dict(zip(TOOLS, ['연필', '지우개', '직선', '사각형', '타원']))


def load(path):
    return json.loads((gzip.open if path.suffix == '.gz' else open)(path, 'rt').read())


def q(values, p):
    s = sorted(values)
    return s[max(0, math.ceil(p * len(s)) - 1)]


def cell(values):
    return f'{q(values, .5):.1f} / {q(values, .9):.1f} / {max(values):.1f}' if values else '-'


def playback(trial):
    """Submitted gaps, skipped frames, and the gaps an ideal renderer would get from the same ticks."""
    log = trial['log']
    rows = [r for r in log['renders'] if r['phase'] == 'play' and r['play']]
    ids = [int(r['play'][-3:]) - 1 for r in rows]
    skipped = sum((b - a - 1) % 24 for a, b in zip(ids, ids[1:]))
    submit = [b['end'] - a['end'] for a, b in zip(rows, rows[1:])]
    frame = [b['frameTime'] - a['frameTime'] for a, b in zip(rows, rows[1:])]
    ticks = [b - a for a, b in zip(log['ticks'], log['ticks'][1:])]
    # Replay the app's clock on the recorded ticks: the gaps any renderer would get.
    ideal, bank, last = [], 0, log['ticks'][0]
    for a, b in zip(log['ticks'], log['ticks'][1:]):
        bank += b - a
        if bank >= 50:
            ideal.append(b - last)
            last, bank = b, bank % 50
    saves = [s for s in log['saves'] if s['phase'] == 'play']
    return dict(frames=len(rows), skipped=skipped, submit=submit, frame=frame, ticks=ticks, ideal=ideal[1:],
                render=[r['end'] - r['t'] for r in rows], saves=saves)


def collect(files):
    out = defaultdict(lambda: defaultdict(list))
    for f in files:
        data = load(f)
        if data['round'] == '0':
            continue
        for t in data['trials']:
            key = (f"{t['w']}×{t['h']}", t['mode'])
            c = out[key]
            assert t['reopenedSame'] and not t['errors'], (f, key, t['errors'])
            log, ev = t['log'], t['log']['events']
            if t.get('control'):
                c['play'].append(playback(t))
                continue
            assert t['sameAfterUndo']
            for r in log['renders']:
                r['input'] = ev[r['ev']] if r['ev'] >= 0 else None
            by = defaultdict(list)
            for r in log['renders']:
                by[r['phase']].append(r)
            for skin in ('off', 'on'):
                for tool in TOOLS:
                    k = f'{tool}:{skin}'
                    for source in ('move', 'touch'):
                        rows = by[f'{source}:{k}']
                        used = set()
                        for r in rows:
                            e = r['input']
                            if e and e['type'] == 'pointermove' and e['phase'] == r['phase'] and r['ev'] not in used:
                                used.add(r['ev'])
                                c[f'{source}work', tool, skin].append(r['end'] - e['t'])
                                c[f'{source}stamp', tool, skin].append(r['end'] - e['stamp'])
                        moves = [r for r in rows if r['input'] and r['input']['type'] == 'pointermove']
                        c[f'{source}gap', tool, skin] += [b['end'] - a['end'] for a, b in zip(moves, moves[1:])]
                        got = [e for e in ev if e['phase'] == f'{source}:{k}' and e['type'] == 'pointermove']
                        c[f'{source}events', tool, skin].append(len(got))
                        c[f'{source}samples', tool, skin].append(sum(len(e['xy']) for e in got))
                        c[f'{source}renders', tool, skin].append(len(moves))
                    for n in ('undo', 'redo', 'undo2', 'cancel'):
                        kind, name = ('pointercancel', 'cancel') if n == 'cancel' else ('keydown', n.rstrip('2'))
                        start = [e for e in ev if e['phase'] == f'{n}:{k}' and e['type'] == kind]
                        rows = by[f'{n}:{k}']
                        if n == 'cancel' and tool in TOOLS[:2]:
                            continue
                        assert start and rows, (n, k)
                        assert all(e['trusted'] for e in start)
                        c[name, tool, skin].append(rows[0]['end'] - start[-1]['t'])
            c['play'].append(playback(t))
            c['saves'] += [s['done'] - s['t'] for s in log['saves'] if 'done' in s and s['phase'] != 'persist']
            c['unfinished'].append(sum('done' not in s for s in log['saves']))
    return out


def tables(title, data):
    every = sorted(data)
    keys = [k for k in every if data[k]['saves']]
    keys.sort(key=lambda k: k[0] != '256×256')
    print(f'\n## {title}\n\n값은 중앙값 / p90 / 최대이며 단위는 ms다. 예열은 제외했다.')
    for source, name in (('move', '마우스 그리기'), ('touch', '취소 전 터치 미리보기')):
        print(f'\n### {name}\n\n| 그림 | 조건 | 어니언 | 도구 | 처리 | 제출 간격 | 이벤트/렌더 | 판정 |\n|---|---|---|---|---|---|---|---|')
        for k in keys:
            for skin in ('off', 'on'):
                for tool in TOOLS if source == 'move' else TOOLS[2:]:
                    w, g = data[k][f'{source}work', tool, skin], data[k][f'{source}gap', tool, skin]
                    n, m = sum(data[k][f'{source}events', tool, skin]), sum(data[k][f'{source}renders', tool, skin])
                    ok = q(w, .9) <= 33.3 and q(g, .9) <= 33.3
                    print(f"| {k[0]} | {k[1]} | {skin} | {KO[tool]} | {cell(w)} | {cell(g)} | {n}/{m} | {'통과' if ok else '초과'} |")
    print('\n### 취소와 이력\n\n| 그림 | 조건 | 어니언 | 동작 | 표본 | 입력부터 제출 | 판정 |\n|---|---|---|---|---|---|---|')
    for k in keys:
        for skin in ('off', 'on'):
            for name, ko in (('cancel', '도형 취소'), ('undo', '실행 취소'), ('redo', '다시 실행')):
                v = [x for tool in TOOLS for x in data[k][name, tool, skin]]
                print(f"| {k[0]} | {k[1]} | {skin} | {ko} | {len(v)} | {cell(v)} | {'통과' if q(v, .9) <= 100 else '초과'} |")
    print('\n### 재생\n\n| 그림 | 조건 | 제출 | 누락 | 제출 간격 | 프레임 시각 간격 | 재생 렌더 | 화면 갱신 간격 | 시계만의 간격 | 50ms 판정 |\n|---|---|---|---|---|---|---|---|---|---|')
    for k in keys + [k for k in every if k not in keys]:
        p = data[k]['play']
        flat = lambda n: [x for t in p for x in t[n]]
        s = flat('submit')
        print(f"| {k[0]} | {k[1]} | {sum(t['frames'] for t in p)} | {sum(t['skipped'] for t in p)} | {cell(s)} | {cell(flat('frame'))} | {cell(flat('render'))} | {cell(flat('ticks'))} | {cell(flat('ideal'))} | {'통과' if q(s, .9) <= 50 else '초과'} |")
    print('\n### 저장\n\n| 그림 | 조건 | 저장 완료 | 미완료 | put부터 완료 | 재생 중 저장 |\n|---|---|---|---|---|---|')
    for k in keys:
        c = data[k]
        print(f"| {k[0]} | {k[1]} | {len(c['saves'])} | {sum(c['unfinished'])} | {cell(c['saves'])} | {sum(len(t['saves']) for t in c['play'])} |")


def checks(root):
    print('\n## 정확성\n\n| 그림 | 조건 | 어니언 | 렌더 검사 | 실패 | 화면 최대 차이 | 재현 비교 | 순서·픽셀 불일치 | 기하 차이 | 되돌리기·취소 차이 | 재생 제출 | 재열기 |\n|---|---|---|---|---|---|---|---|---|---|---|---|')
    for f in sorted(root.glob('verify-*.json*')):
        for t in load(f)['trials']:
            v = t['verify']
            r = v['rows']
            bad = sum(not o['inOrder'] or o['sent'] != o['delivered'] or o['vsSequential'] > 0 for x in r for o in x['order'])
            bad += sum(x > 0 for x in v['pixelPerfect']['vsSequential'])
            shape = sum(x.get('vsOracle', 0) for x in r) + sum(x['ellipse']['stray'] + x['ellipse']['asym'] for x in r if 'ellipse' in x)
            back = sum(len(x['undoLeft']) + x['redoDiff'] + x.get('cancelDiff', 0) + len(x.get('undoAfterCancel', [])) for x in r)
            assert all(x['changed'] > 0 and x['changedCels'] == ['1:12'] for x in r)
            assert v['controls'] == dict(rgba=1, clean=0, display=1)
            print(f"| {t['w']}×{t['h']} | {t['mode']} | {'on' if t['skin'] else 'off'} | {v['checks']} | {len(v['fails'])} | {v['maxDiff']:.2f} | {v['replays']} | {bad} | {shape} | {back} | {len(v['play'])} | {'일치' if v['reopenSame'] and not v['reopened']['fails'] else '불일치'} |")


root = Path(sys.argv[1])
print('# 측정 결과\n\n`tools/report.py`가 원자료에서 만든 표다.')
for engine, title in (('headless', 'Chromium headless shell'), ('gpu', 'Chromium 새 headless (GPU 경로)')):
    files = sorted(root.glob(f'time-{engine}-*.json*'))
    if files:
        tables(title, collect(files))
checks(root)
