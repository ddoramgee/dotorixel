# Web 1.3 · SHARED-003 · WEB-013 reference sharing experiment

Local investigation on `ddoramgee/web/reference-sharing`, based on `891ed0e`. Web owns the measurements. No Apple assignment was active. Keep the product at 256 px. Validation, policy and adoption remain open.

## Evidence

[Per-tab measurements](results.md) include the exact retained byte estimates, observed depths, sampled memory and timings. The corresponding JSON file is named after each run. A two-tab row reports one artwork's timings and history alongside the shared renderer and WASM peaks.

## Setup

- Each measurement script invocation uses one headless Chromium 145.0.7632.6 process launched via Playwright on Apple M2, 16 GiB, Darwin 27.2.0, Node 22.12.0. Each condition uses a new isolated browser context, a 768×768 viewport and routed static assets. No existing browser data or listening server. JSON includes UTC start, load and swap at entry.
- One run per combination, in [matrix order](matrix.sh). One or two actual artwork tabs in one editor, no spare blank tab. In pairs, both are resident before drawing and receive alternating groups of ten strokes. Each has a distinct document ID and independent allocations. Tabs carry the same pixel pattern. Each receives 130 pencil strokes on layer 2, frame 13 of a 256×256, four pixel layer, 24 frame document, including one hidden layer. One mode edits a single cel. All mode also flips all 96 cels vertically within each stroke before commit. The reference stays fixed.
- Each tab adds a visible bottom layer with an opaque white 3000×3002 PNG and 36,024,000 decoded RGBA bytes per artwork. This matches Earth decoded size. The simple PNG compresses much better than Earth's photo. File I/O, decode and content costs do not represent the photo.
- Both isolated copies apply the cel COW and history probes from local commit 3a318a4. Deep keeps `Vec<u8>`. Shared wraps only the immutable reference source in `Arc<Vec<u8>>`. A placement remains a value in each layer. Both use 64 MiB (67,108,864 B) per tab and undo + redo ≤ 100. An early run failed on a JS helper scope error during the branch check. After exporting the helpers we restarted the matrix.

## Accounting

Raw stats arrays give undo, redo, additional bytes, union bytes and smallest standalone bytes in that order. The Rust probe visits the current document and both stacks. Across live nonempty buffers it keys on allocation address, independently within each state and across states. Different allocations with identical contents count separately. Shared counts each reference allocation once, including a 20 B wasm32 Arc/Vec estimate. Deep counts each snapshot’s own reference vector with the Vec already inline. It sums RGBA lengths, approximate Arc header and Vec for each distinct cel buffer, plus each document's inline size, layer and frame entries, name bytes, UUID keys and canvas values. Subtract the cheapest standalone state, recomputing after each eviction. These are estimates on wasm32. Unused capacity, hash controls, deque slack, allocator rounding, pending edit, temporary accounting sets, shell metadata and encoded blobs are outside this model.

On change, the ring keeps the newest 100, discards redo and removes oldest undo entries until the estimate fits. No-op and traversal leave the combined history intact. A one-step overflow is outside the measured fixture domain and trips an assertion in the patch. No oversized step was attempted. Admission control, aggregate pressure handling and user consent are unverified.

## Timing and checks

- Browser performance clock in ms, nearest rank. Stroke spans synchronous drawStart through drawEnd including any synchronous save preparation. Save spans IndexedDB documents.put entry through transaction completion. Stroke to saved starts at drawStart. These overlap. Wait for each write before the next stroke. Exclude the intentional abort from successful save timing. Undo and redo time the synchronous tab action before checking pixels. No pointer dispatch, paint-to-screen or durable disk flush timings. One to five traversal samples in short histories make p95 descriptive only.
- Sample after setup, first and every fifth stroke per tab, every fifth traversal and each endpoint, branch and reload. WASM is exported linear memory buffer length across the whole editor. RSS is the renderer process sample from CDP PID and ps, including JS and other pages of memory. Never add them. Sampling can miss brief peaks. Checks allocate snapshots and may inflate peaks. The shared lock and stops follow the earlier studies. Stop if renderer RSS reaches 3300 MiB, WASM reaches 3400 MiB or memory_pressure reports below 15% free. These are host precautions, not recommended device limits.
- Abort the 129th stroke's transaction on each tab. Require the failure banner, current pixels at 129, stored pixels at 128, successful retry on stroke 130 and cleared banner. Verify the pencil cel on every traversal, all 96 cels and metadata at endpoints, after branching and on session reload. Check decoded reference bytes on live snapshots and after reload. IndexedDB records store a PNG blob. Reload must restore tab identities, pixels and empty histories.
- At full depth undo once, end an empty stroke, cancel an empty stroke, then commit a different dot at x=150. Require unchanged stacks for the first two and no redo for the branch. Undo and restore x=129 before reopening. These checks do not simulate cancelling an already committed stroke.

## Reproduce

Use a clean checkout with project dependencies, the matching Playwright Chromium, macOS host tools, Rust wasm target and wasm-pack. The build refuses an existing target/ref-deep or target/ref-shared. The matrix overwrites the named JSON files. Keep the original evidence separately when repeating.

```sh
d=docs/research/reference-sharing
sh "$d/build.sh"
node "$d/edges.mjs"
sh "$d/matrix.sh"
sh "$d/measure.sh" deep-replace-ref-2 shared-replace-ref-2 deep-remove-ref-2 shared-remove-ref-2
node "$d/summary.mjs" > "$d/results.md"
```

## Accounting cross-check

For this fixed layout, a distinct cel costs 262,144 + 20 B. Deep adds 3,738 B of metadata and 36,024,000 B of reference per step. Shared adds 3,698 B of metadata per step. Its one 36,024,020 B allocation cancels against the standalone document. The smaller inline layer layout saves 8 B × 5 layers per document. A standalone document therefore falls by just 20 B (61,195,482 → 61,195,462). Attributing RGBA to every snapshot under sharing would overcount by 3,602,400,000 B at depth 100 even before header adjustments. Compared with the prior *no-reference* case (26,580,400 B at 100 steps), the extra layer and name still cost 5,800 B across those steps. The measured union uses live addresses throughout. This arithmetic cross-check applies only while the fixture dimensions and source stay fixed.

[No-op check](edges.txt) runs against the shared WASM. At exactly 614 B, undo a layer addition and write transparent black over the same value. Restoring the pending baseline when equal preserves 614 B and the redo step. The prior layout had grown from 630 to 906 B. This experimental end_edit needs mutable access only inside the patched copy. Test-only Rust callers and Apple bindings were outside the WASM build. A changed edit that also detaches an unchanged cel still pays for the distinct allocation.

The small equal-content replacement in edges.mjs uses distinct IDs with the same bytes. Increasing each of the two reference lengths by 400 B raises additional cost from 664 to 1,464 B. Undo and redo keep both allocations charged.

## Observations and recommendation

Across eight conditions, 12 tab histories received 1,560 strokes with 12 intentional aborts. All recovered, traversed every retained step in both directions, branched and reopened. The 490 samples reported at least 50% free. Depth and cost per artwork were identical at one and two tabs.

| Edit | Deep depth | Deep extra B | Shared depth | Shared extra B |
|---|---:|---:|---:|---:|
| Single cel | 1 | 36,289,902 | 100 | 26,586,200 |
| All 96 | 1 | 61,195,482 | 2 | 50,342,884 |

With two tabs, single-cel sampled WASM fell from 300.5 to 231.8 MiB and renderer RSS from 786.7 to 734.7 MiB. For whole flips these fell from 386.1 to 300.5 MiB and 1,035.4 to 791.4 MiB. Stroke p95 across all tabs went from 39.7–41.9 to 26.7–29.5 ms. Save p95 ranges overlapped (13.0–14.2 vs 13.2–14.4 ms). Shared single-cel undo/redo p95 was 4.2–4.4 ms. Deep produced only one observation per action per tab. A single ordered pass on this host gives no reliable ranking for small differences.

Prioritize immutable source sharing for a future implementation review. It preserved 100 ordinary steps with less sampled memory even at two tabs. Whole flips still charge every changed cel. A tab budget cannot bound pending edits, serialization, retained PNG blobs, the workspace total or transient reloads. Keep policy open pending oversized-edit recovery and workspace pressure tests. Apple needs separate native allocation, source lifetime, undo, isolation and recovery checks. This study changes no product, shared contract or Apple code.

## Separate two-tab checks

[lifecycle.mjs](lifecycle.mjs) starts fresh per case. After one dot in each tab, replace white with a separately allocated cyan PNG of equal dimensions or remove white. Check both tabs before, after, after undo, after redo and on reopening the redone result. Each check compares the pencil cel, reference presence, ID, all decoded channels and placement, reading both live snapshots and IndexedDB PNGs. The second tab retains its original history until reload. The white placement uses scale 0.08 at the origin. Replacement uses automatic fit (x ≈ 0.08527, scale ≈ 0.0852765). No manual rotation or separate restart at the undo midpoint was tested.

Sharing retains the first stroke as well as the reference action. Replacement adds 36,027,718 B to the previous 265,862 B because both sources are live. Removal also leaves the original charged in history as the cheapest standalone document now has no reference. The deep build evicts the first stroke in both cases. See [reference change rows](results.md#reference-changes-after-one-pencil-stroke).

All four checks passed without a resource stop, as did the eight drawing conditions.
