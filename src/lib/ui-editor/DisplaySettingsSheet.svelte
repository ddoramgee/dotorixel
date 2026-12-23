<script lang="ts">
	import type { Snippet } from 'svelte';
	import BottomSheet from '$lib/ui/BottomSheet.svelte';
	import * as m from '$lib/paraglide/messages';
	import { keepShortcutsFromEditor } from './guide-settings-keys';

	interface Props {
		open: boolean;
		onClose: () => void;
		children: Snippet;
	}

	let { open, onClose, children }: Props = $props();

	// BottomSheet closes itself on Escape. Marking the event handled first keeps
	// the editor's Escape handler from also clearing the selection.
	function handleWindowKeyDown(event: KeyboardEvent): void {
		if (open && event.key === 'Escape') event.preventDefault();
	}

	// The sheet is modal, yet focus can stay on the canvas behind it. Listen on
	// the document so shortcuts are held back wherever focus is.
	function handleDocumentKeyDown(event: KeyboardEvent): void {
		if (open) keepShortcutsFromEditor(event);
	}
</script>

<svelte:window onkeydowncapture={handleWindowKeyDown} />
<svelte:document onkeydown={handleDocumentKeyDown} />

<BottomSheet {open} onclose={onClose} isBackdropDimmed={false} label={m.label_displaySettings()}>
	<div class="display-settings-sheet">
		<div class="drag-handle"></div>
		<div class="sheet-body">
			{@render children()}
		</div>
	</div>
</BottomSheet>

<style>
	.display-settings-sheet {
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
		/* Leaves the canvas visible above the sheet for live preview. */
		max-height: 60dvh;
		padding-bottom: max(12px, env(safe-area-inset-bottom, 0px));
		background: var(--ds-bg-elevated);
		border-top: 1px solid var(--ds-border-subtle);
		border-radius: 16px 16px 0 0;
		box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.12);
	}

	.drag-handle {
		width: 36px;
		height: 4px;
		margin: 8px auto;
		border-radius: 2px;
		background: var(--ds-border);
		flex-shrink: 0;
	}

	.sheet-body {
		box-sizing: border-box;
		width: 100%;
		max-width: 480px;
		min-height: 0;
		margin: 0 auto;
		padding: 0 20px;
		overflow-y: auto;
		touch-action: pan-y;
	}
</style>
