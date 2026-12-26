<script lang="ts">
	import { availableFormats, exportAs, type ExportFormat } from '$lib/canvas/export';
	import type { RecoveryDrawing } from '$lib/session/session-recovery';
	import * as m from '$lib/paraglide/messages';

	let { drawings }: { drawings: readonly RecoveryDrawing[] } = $props();
	let failed = $state.raw<RecoveryDrawing>();

	function preview(canvas: HTMLCanvasElement, drawing: RecoveryDrawing) {
		const { width, height } = drawing.sources.document();
		canvas.width = width;
		canvas.height = height;
		const image = new ImageData(new Uint8ClampedArray(drawing.pixels), width, height);
		canvas.getContext('2d')?.putImageData(image, 0, 0);
	}

	function download(drawing: RecoveryDrawing, format: ExportFormat) {
		failed = undefined;
		try {
			exportAs(format, drawing.name, drawing.sources);
		} catch (error) {
			console.error('Recovery export failed', error);
			failed = drawing;
		}
	}
</script>

<main>
	{#each drawings as drawing (drawing)}
		<fieldset>
			<legend>{drawing.name}</legend>
			<div class="outputs">
				<canvas use:preview={drawing} aria-hidden="true"></canvas>
				{#each availableFormats as format (format.id)}
					<button type="button" onclick={() => download(drawing, format)}>
						{m.action_exportFormat({ format: format.label() })}
					</button>
				{/each}
			</div>
			{#if failed === drawing}
				<p role="alert">{m.session_export_failed()}</p>
			{/if}
		</fieldset>
	{/each}
</main>

<style>
	main {
		display: grid;
		gap: var(--ds-space-5);
		max-width: 52rem;
		margin: auto;
		padding: var(--ds-space-5);
		font-family: var(--ds-font-body);
		color: var(--ds-text-primary);
	}

	fieldset {
		min-width: 0;
		border: 1px solid var(--ds-border);
		border-radius: 8px;
		padding: var(--ds-space-4);
	}

	legend {
		overflow-wrap: anywhere;
		font-weight: bold;
	}

	.outputs {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--ds-space-3);
	}

	canvas {
		width: 80px;
		height: 80px;
		object-fit: contain;
		image-rendering: pixelated;
		background: var(--ds-bg-surface);
	}

	button {
		min-height: var(--ds-touch-target-min);
		padding: 0 var(--ds-space-4);
		border: 1px solid var(--ds-border);
		border-radius: 8px;
		background: var(--ds-bg-elevated);
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	button:hover {
		background: var(--ds-bg-hover);
	}
</style>
