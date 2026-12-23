<script lang="ts">
	import type { Snippet } from 'svelte';
	import { clickOutside } from '$lib/click-outside';
	import * as m from '$lib/paraglide/messages';
	import { keepShortcutsFromEditor } from './guide-settings-keys';

	interface Props {
		/** The button that opened the popover; Escape returns focus to it. */
		triggerEl?: HTMLElement;
		/** Control group holding the trigger; pressing inside it keeps the popover open. */
		triggerGroupEl?: HTMLElement;
		onClose: () => void;
		children: Snippet;
	}

	let { triggerEl, triggerGroupEl, onClose, children }: Props = $props();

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
	class="center-guides-popover"
	role="dialog"
	aria-label={m.label_centerGuides()}
	tabindex="-1"
	onkeydown={keepShortcutsFromEditor}
	use:focusOnOpen
	use:clickOutside={{ onClose, exclude: triggerGroupEl ? [triggerGroupEl] : [] }}
>
	<h2 class="title">{m.label_centerGuides()}</h2>
	{@render children()}
</div>

<style>
	.center-guides-popover {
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

	.title {
		margin: 0 0 12px;
		font-family: var(--ds-font-body);
		font-size: 14px;
		font-weight: 600;
		color: var(--ds-text-primary);
	}
</style>
