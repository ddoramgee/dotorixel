<script lang="ts">
	import { openReferenceBitmap } from '$lib/reference-images/image-bounds';
	import { recoveryLabel } from '$lib/ui-editor/recovery-label';
	import * as m from '$lib/paraglide/messages';
	import { onMount } from 'svelte';
	import type { RecoveryItem, Unavailable } from '$lib/session/session-storage';
	import { compositeForExportSummary, type DocumentRecord } from '$lib/session/session-storage-types';
	import { documentName } from '$lib/canvas/automatic-names';
	let {
		items,
		unavailable,
		onRetry,
		initial,
		onClose,
		onSave,
		onLater,
		onRefresh,
		onSaved
	}: {
		items: RecoveryItem[];
		unavailable: Unavailable[];
		onRetry: () => Promise<void>;
		initial?: RecoveryItem;
		onClose: () => void;
		onSave: (item: RecoveryItem, name: string) => Promise<void>;
		onLater: (item: RecoveryItem) => Promise<void>;
		onRefresh: () => Promise<void>;
		onSaved: () => void;
	} = $props();
	let dialog: HTMLDialogElement;
	let pin = $state.raw<RecoveryItem | undefined>();
	let show = $state(true),
		busy = $state(false),
		name = $state(''),
		message = $state(''),
		stale = $state(false);
	function select(i?: RecoveryItem) {
		pin = i;
		show = true;
		message = '';
		stale = false;
		name = i ? m.recovery_suffix({ name: documentName(i.other) }) : '';
	}
	onMount(() => {
		select(initial);
		dialog.showModal();
		return () => dialog.close();
	});
	function cancel(e: Event) {
		e.preventDefault();
		if (!busy) onClose();
	}
	function pixels(d: DocumentRecord) {
		const c = document.createElement('canvas');
		c.width = d.width;
		c.height = d.height;
		c.getContext('2d')!.putImageData(
			new ImageData(new Uint8ClampedArray(compositeForExportSummary(d)), d.width, d.height),
			0,
			0
		);
		return c;
	}
	function preview(c: HTMLCanvasElement, d: DocumentRecord) {
		const ref = d.layers.find((l) => l.kind === 'reference');
		let stopped = false;
		(async () => {
			const ctx = c.getContext('2d')!;
			if (ref && show && ref.visible) {
				const b = await openReferenceBitmap(ref.sourceBlob);
				if (stopped) {
					b.close();
					return;
				}
				const { x, y, scale, rotation = 0 } = ref.placement;
				ctx.save();
				ctx.imageSmoothingEnabled = false;
				ctx.globalAlpha = ref.opacity;
				ctx.translate(x, y);
				ctx.scale(scale, scale);
				ctx.translate([0, b.height, b.width, 0][rotation], [0, 0, b.height, b.width][rotation]);
				ctx.rotate((rotation * Math.PI) / 2);
				ctx.drawImage(b, 0, 0);
				b.close();
				ctx.restore();
			}
			ctx.drawImage(pixels(d), 0, 0);
		})().catch(() => {
			message = m.recovery_unreadable();
			stale = true;
		});
		return {
			destroy() {
				stopped = true;
			}
		};
	}
	async function act(copy: boolean) {
		if (!pin || busy) return;
		busy = true;
		message = '';
		try {
			if (copy) await onSave(pin, name.trim());
			else await onLater(pin);
		} catch (e) {
			stale = e instanceof Error && e.message === 'Changed';
			message = stale
				? m.recovery_changed()
				: e instanceof DOMException && e.name === 'QuotaExceededError'
					? m.recovery_quota()
					: m.recovery_failed();
		} finally {
			busy = false;
		}
	}
</script>
<dialog bind:this={dialog} aria-labelledby="review-title" oncancel={cancel}>
	<header>
		<h2 id="review-title">{m.recovery_title()} ({items.length + unavailable.length})</h2>
		<button disabled={busy} onclick={onClose}>{m.action_close()}</button>
	</header>
	{#if pin}
		<h3>{documentName(pin.other)} · {recoveryLabel(pin.reason)}</h3>
		{#if pin.damaged}<p>{m.recovery_damaged()}</p>{/if}
		{#key show}
			<section>
				{#each (pin.accepted ? [pin.accepted, pin.other] : [pin.other]) as doc}
					{@const label = doc === pin.other ? m.recovery_other() : m.recovery_current()}
					<figure>
						<figcaption>{label}</figcaption>
						<canvas aria-label={label} width={doc.width} height={doc.height} use:preview={doc}></canvas>
						<div>
							{doc.layers.find(layer => layer.kind === 'reference')?.name ?? m.recovery_pixels()}
							· {doc.width} × {doc.height}
						</div>
						<a download="pixels.png" href={pixels(doc).toDataURL()}>{m.recovery_export()}</a>
					</figure>
				{/each}
			</section>
		{/key}
		{#if !pin.damaged}
			<button aria-pressed={show} onclick={() => show = !show}>
				{show ? m.recovery_pixels() : m.recovery_reference()}
			</button>
			<label>{m.recovery_name()} <input bind:value={name} disabled={busy} /></label>
			<p>{m.recovery_description()}</p>
		{/if}
		{#if message}<p role="alert">{message}</p>{/if}
		<footer>
			<button disabled={busy} onclick={() => select()}>{m.recovery_back()}</button>
			<button disabled={busy} onclick={() => act(false)}>{m.recovery_later()}</button>
			{#if stale || pin.damaged}
				<button onclick={async () => { if (pin?.damaged) await onRetry(); else { await onRefresh(); select(); } }}>{m.session_restore_retry()}</button>
			{:else}
				<button class="primary" disabled={busy || !name.trim()} onclick={() => act(true)}>
					{busy ? m.recovery_saving() : message ? m.autosave_retry() : m.recovery_save()}
				</button>
			{/if}
		</footer>
	{:else}
		{#each unavailable as entry}
			<p>{entry.name} · {m.recovery_unreadable()}</p>
			<button onclick={onRetry}>{m.session_restore_retry()}</button>
		{/each}
		{#each items as item, i}
			<button onclick={() => select(item)}>
				{m.recovery_compare({ number: i + 1 })} · {documentName(item.other)} · {recoveryLabel(item.reason)}
			</button>
		{/each}
		<button onclick={onSaved}>{m.recovery_saved()}</button>
	{/if}
</dialog>

<style>
	dialog {
		width: min(620px, 95vw);
		max-width: 95vw;
		max-height: 90dvh;
		margin: auto;
		padding: 20px;
		border: 1px solid #947e67;
		border-radius: 14px;
		color: #392c23;
		background: #fffaf1;
		font: 15px/1.45 system-ui;
		overflow: auto;
	}
	dialog::backdrop {
		background: #24180a66;
	}
	h2,
	h3,
	p {
		margin: 0.65em 0;
		overflow-wrap: anywhere;
	}
	h2 {
		font-size: 19px;
	}
	button,
	input {
		background: white;
		border: 1px solid #987851;
		border-radius: 6px;
		padding: 9px 12px;
		margin: 4px 0;
		color: inherit;
		font: inherit;
		max-width: 100%;
	}
	label {
		display: block;
	}
	button {
		cursor: pointer;
	}
	button:focus-visible,
	input:focus-visible,
	a:focus-visible {
		outline: 3px solid #1768c9;
	}
	.primary {
		color: white;
		background: #60401d;
	}
	header,
	footer,
	section {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
	}
	footer {
		flex-wrap: wrap;
	}
	section {
		justify-content: center;
		align-items: flex-start;
	}
	figure {
		margin: 0;
		width: 48%;
		text-align: center;
		overflow-wrap: anywhere;
	}
	canvas {
		image-rendering: pixelated;
		width: min(100%, 220px);
		background: repeating-conic-gradient(#ede4d9 0 25%, white 0 50%) 0/16px 16px;
	}
	@media (max-width: 600px) {
		dialog {
			margin: auto auto 0;
			padding: 12px;
			font-size: 14px;
		}
		button {
			min-height: 42px;
		}
	}
</style>
