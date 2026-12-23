<script lang="ts">
	import type { Snippet } from 'svelte';
	import { clickOutside } from '$lib/click-outside';
	import * as m from '$lib/paraglide/messages';

	interface Props {
		/** The button that opened the popover; Escape returns focus to it. */
		triggerEl?: HTMLElement;
		onClose: () => void;
		children: Snippet;
	}

	let { triggerEl, onClose, children }: Props = $props();

	function focusOnOpen(node: HTMLElement): void {
		node.focus({ preventScroll: true });
	}

	// Capture phase plus preventDefault: the editor's own Escape handler would
	// otherwise also clear the selection being compared against the guides.
	function handleWindowKeyDown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		onClose();
		triggerEl?.focus();
	}
</script>

<svelte:window onkeydowncapture={handleWindowKeyDown} />

<div
	class="display-settings-popover"
	role="dialog"
	aria-label={m.label_displaySettings()}
	tabindex="-1"
	use:focusOnOpen
	use:clickOutside={{ onClose, exclude: triggerEl ? [triggerEl] : [] }}
>
	{@render children()}
</div>

<style>
	.display-settings-popover {
		position: absolute;
		top: 100%;
		right: 0;
		z-index: 100;
		box-sizing: border-box;
		width: 300px;
		max-height: calc(100dvh - 64px);
		margin-top: var(--ds-space-2);
		padding: 16px;
		overflow-y: auto;
		background: var(--ds-bg-elevated);
		border: 1px solid var(--ds-border-subtle);
		border-radius: 8px;
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
		outline: none;
	}
</style>
