"""Patch the disposable copy only: one axis limit and two observation points."""
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
assert root != Path.cwd().resolve()


def edit(file, old, new):
    path = root / file
    text = path.read_text()
    assert text.count(old) == 1, (file, old)
    path.write_text(text.replace(old, new))


edit('crates/core/src/canvas.rs', 'pub const MAX_DIMENSION: u32 = 256;',
     'pub const MAX_DIMENSION: u32 = 320;')
edit('src/lib/canvas/editor-session/workspace.svelte.ts', 'constructor(deps: WorkspaceDeps) {',
     'constructor(deps: WorkspaceDeps) {\n\t\tif (typeof window !== "undefined") (window as any).ws = this;')
edit('src/lib/canvas/PixelCanvasView.svelte', '\t\trenderPixelCanvas(\n',
     '\t\t(window as any).probe.render(renderPixelCanvas,\n')
