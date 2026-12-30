# Web 1.3 · SHARED-003 · WEB-013 history budget experiment

Local investigation on `ddoramgee/web/history-budget`, based on `891ed0e`. Web owns the measurements. No Apple assignment was active. Keep the product at 256 px. Validation, policy and adoption remain open.

## Evidence

[Per-tab measurements](results.md) include the exact retained byte estimates, observed depths, sampled memory and timings. The corresponding JSON file is named after each run. A two-tab row reports one artwork's timings and history alongside the shared renderer and WASM peaks.

## Setup

- One headless Chromium 145.0.7632.6 process launched via Playwright on Apple M2, 16 GiB, Darwin 27.2.0, Node 22.12.0. Each condition uses a new isolated browser context, a 768×768 viewport and routed static assets. No existing browser data or listening server. JSON includes UTC start, load and swap at entry.
- One run per combination, in [matrix order](matrix.sh). One or two actual artwork tabs in one editor, no spare blank tab. In pairs, both are resident before drawing and receive alternating groups of ten strokes. Each has a distinct document ID and independent allocations. Tabs carry the same pixel pattern. Each receives 130 pencil strokes on layer 2, frame 13 of a 256×256, four pixel layer, 24 frame document, including one hidden layer. One mode edits a single cel. All mode also flips all 96 cels vertically within each stroke before commit. The reference stays fixed.
- Ref adds a visible bottom layer with an opaque white 3000×3002 PNG and 36,024,000 decoded RGBA bytes per artwork. This matches Earth decoded size and exercises the existing deep clone on edit and traversal. The simple PNG compresses much better than Earth's photo. File I/O, decode and content costs do not represent the photo.
- The isolated build applies the cel patch and instrumentation derived from local studies `a98a1fd` and `684bde9`. The same WASM receives the budget at journal construction. No dimension override. A preliminary check assumed the reference was last. The builder normalizes it to the bottom. The check was corrected and the matrix started afresh.

## Accounting

Raw stats arrays give undo, redo, additional bytes, union bytes and smallest standalone bytes in that order. The Rust probe visits the current document and both stacks. Across live nonempty buffers it keys on allocation address, independently within each state and across states. Different allocations with identical contents count separately. Reference vectors remain separate. It sums RGBA lengths, approximate Arc header and Vec for each distinct cel buffer, plus each document's inline size, layer and frame entries, name bytes, UUID keys and canvas values. Subtract the cheapest standalone state, recomputing after each eviction. These are estimates on wasm32. Unused capacity, hash controls, deque slack, allocator rounding, pending edit, temporary accounting sets, shell metadata and encoded blobs are outside this model.

On change, the ring keeps the newest 100, discards redo and removes oldest undo entries until the estimate fits. No-op and traversal leave the combined history intact. A one-step overflow is outside the measured fixture domain and trips an assertion in the patch. Only the separate decision model exercises that proposal.

## Timing and checks

- Browser performance clock in ms, nearest rank. Stroke spans synchronous drawStart through drawEnd including any synchronous save preparation. Save spans IndexedDB documents.put entry through transaction completion. Stroke to saved starts at drawStart. These overlap. Wait for each write before the next stroke. Exclude the intentional abort from successful save timing. Undo and redo time the synchronous tab action before checking pixels. No pointer dispatch, paint-to-screen or durable disk flush timings. One to five traversal samples in short histories make p95 descriptive only.
- Sample after setup, first and every fifth stroke per tab, every fifth traversal and each endpoint, branch and reload. WASM is exported linear memory buffer length across the whole editor. RSS is the renderer process sample from CDP PID and ps, including JS and other pages of memory. Never add them. Sampling can miss brief peaks. Checks allocate snapshots and may inflate peaks. The shared lock and stops follow the earlier studies. Stop if renderer RSS reaches 3300 MiB, WASM reaches 3400 MiB or memory_pressure reports below 15% free. These are host precautions, not recommended device limits.
- Abort the 129th stroke's transaction on each tab. Require the failure banner, current pixels at 129, stored pixels at 128, successful retry on stroke 130 and cleared banner. Verify every edited cel on every traversal, all 96 cels and metadata at endpoints, after branching and on session reload. Check decoded reference bytes on live snapshots and after reload. IndexedDB records store a PNG blob. Reload must restore tab identities, pixels and empty histories.
- At full depth undo once, end an empty stroke, cancel an empty stroke, then commit a different dot at x=150. Require unchanged stacks for the first two and no redo for the branch. Undo and restore x=129 before reopening. These checks do not simulate cancelling an already committed stroke.

## Reproduce

Use a clean checkout with project dependencies, the matching Playwright Chromium, macOS host tools, Rust wasm target and wasm-pack. The build refuses an existing target/budget. The matrix overwrites the named JSON files. Keep the original evidence separately when repeating.

```sh
d=docs/research/history-budget
sh "$d/build.sh"
sh "$d/matrix.sh"
node "$d/edges.mjs"
node "$d/summary.mjs" > "$d/results.md"
```

## Interpretation

All 16 conditions completed with no resource stop. Across 24 tab histories, 3,120 measured strokes included 24 intentional aborts. All recovered. The 980 samples reported at least 54% free. One and two tabs gave identical depths per artwork. From 64 to 128 MiB, single-cel depth without a reference stayed at 100 (26,580,400 extra bytes). Whole flips rose from 2 to 5. With a reference the corresponding depths rose from 1 to 3 and 1 to 2. All retained steps were actually undone and redone.

Two reference artworks with flips reached 386.1 versus 502.7 MiB linear memory and 1,069.7 versus 1,152.6 MiB renderer RSS, including reload. Across tabs, stroke p95 was 18.8–21.9 ms without a reference and 38.5–41.8 ms with one. Successful put-to-complete p95 stayed at 12.9–14.4 ms. Zero timings reflect browser clock resolution. This single ordered run cannot distinguish small latency differences caused by the budget from host variation.

For further testing, prefer 64 MiB as a conservative baseline for multiple artworks. It already covers the 100-step single-cel case. If more than one undo with large references is essential today, 128 MiB did retain two or three here. First evaluate sharing immutable reference data and an aggregate workspace guard. A per-tab cap alone cannot bound transient saves, reloads or more tabs. Neither figure establishes a safe device limit. Apple would need independent native memory, ownership, history and recovery checks. No Apple or shared contract changes.

## Boundary findings

[WASM checks and simulated decisions](edges.txt) used small fixtures. Two edits cost 1,016 bytes. Budgets of 1,015, 1,016 and 1,017 retained 1, 2 and 2 respectively. Adding a layer verified subtraction of the smaller standalone state across undo and redo. Eight simulated combinations covered both proposed budgets with a one-byte excess. Only consent plus available headroom kept one undo and dropped redo. Other cases preserved the current value and both stacks. There is no actual admission control, UI or pressure allocation in this model.

A separate same-value write found a limitation. Undoing a layer addition and writing transparent black over transparent black on a shared 8×8 cel returned unchanged and retained redo. The live allocation estimate still grew from 630 to 906 bytes because copy-on-write detached 256 bytes plus 20 bytes overhead. Empty strokes and empty cancellations passed, but a same-value write near the cap can break the byte invariant. Before adoption, restore original sharing on no-op resolution and retest with a tight cap. Do not evict useful history on a no-op.
