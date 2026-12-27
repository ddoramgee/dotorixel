---
title: Measure a single-artwork JSON candidate
status: done
created: 2026-12-27
track: web
---

## Web 1.2 investigation

Compare editable round trips against [WEB-002](WEB-002-artwork-preservation.md). The findings informed [SHARED-002](SHARED-002-document-exchange.md).

## What to build

Exercise the JSON candidate in the Web WASM editor and compare larger workloads. The following acceptance checks reconstruct the investigation from the archived examples and later trials. The follow-ups expanded the original scope.

### Acceptance criteria

- Reopen, edit, save and reopen both 8×8 examples. Compare independent editor snapshots including every Cel, Layer and Frame order and IDs, timings, active IDs, names and numbering. Exclude transient selection and playback state.
- For 씨앗, reveal the hidden half-opacity blue over red at (2,3), erase red and verify blue survives independently. The next Layer gets number 7. For 깜박임, paint white at (2,3) on 빛 in active A. Only that Cel may change among six. Preserve B/A/C at 80/160/240 ms and the rotated PNG underlay.
- Compare complete bytes and restore time to an editable tab against JSON with Base64. Include whole-JSON gzip and separate raw binary on both examples, Landscape and Bounce in Node. In Chromium compare Skyline with and without the Earth photo, adding hybrid in the four-way run. Check rendering separately and report sampled renderer memory.
- Compare raw and hybrid full saves after a one-pixel edit on Bounce and Aurora. Separate snapshot, encoding and final byte preparation from temporary download completion. Verify reopened data outside the timed save. Report distributions and distinguish exchange cost from frequent auto-save.

### Reproduction

Use the [local archive instructions](../docs/research/web-005-007.md#local-archive) in the originating repository. The PR omits the local tag, tools and samples. In the extracted tree, `docs/research/web-005/` holds `seed.json`, `blink.json`, their `-edited.json` counterparts and raw reports. On macOS with the archived toolchain, continue in the same shell after extraction. Initialize Git only inside each fresh extracted directory so the install hook can register Lefthook. For exact historical Node runs extract `56732ee` and `43df59f` separately and follow the original and comparison blocks in the tagged `issues/WEB-005-json-roundtrip.md` from each respective root.

```sh
cd "$out"
git init
bun install --frozen-lockfile
bun run wasm:build
bun run check
samples=$(mktemp -d)
WEB005_OUTPUT="$samples" bun run vitest run json-roundtrip
bun run playwright install chromium
photos=$(mktemp -d)
curl -fLsS 'https://upload.wikimedia.org/wikipedia/commons/9/97/The_Earth_seen_from_Apollo_17.jpg' -o "$photos/earth.jpg"
node experiments/web005/run.mjs "$photos" --hybrid
python3 experiments/web005/verify_hybrid.py "$photos"
saves=$(mktemp -d)
WEB005_OUTPUT="$saves" bun run vitest run json-roundtrip -t bounce
node experiments/web005/run.mjs "$saves" --save
```

See `docs/research/web-005/{chromium,hybrid,save}.md` in that tree for photo provenance, the earlier browser run without `--hybrid`, environment and report commands.

## Results

Hybrid storage reduced exchange size while preserving the PNG. Full recompression remains costly for frequent saves. See the [measurements and limits](../docs/research/web-005-007.md#web-005) and [local archive instructions](../docs/research/web-005-007.md#local-archive).
