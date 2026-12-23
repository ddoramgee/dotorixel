<script lang="ts">
	import {
		CENTER_GUIDE_AXES,
		CENTER_GUIDE_LINE_STYLES,
		parseCenterGuideColor,
		type CenterGuideAppearance,
		type CenterGuideAxes,
		type CenterGuideLineStyle
	} from '$lib/canvas/center-guides';
	import * as m from '$lib/paraglide/messages';

	interface Props {
		showGrid: boolean;
		showCenterGuides: boolean;
		centerGuideAxes: CenterGuideAxes;
		centerGuideAppearance: CenterGuideAppearance;
		/**
		 * `docked` fills the center guides popover, beside the toolbar's own grid
		 * button. `touch` adds the grid switch and raises every control to the
		 * touch-target minimum.
		 */
		variant?: 'docked' | 'touch';
		onGridToggle: () => void;
		onCenterGuidesToggle: () => void;
		onCenterGuideAxesChange: (axes: CenterGuideAxes) => void;
		onCenterGuideLineStyleChange: (lineStyle: CenterGuideLineStyle) => void;
		/** Receives uppercase `#RRGGBB`; never called with an incomplete or invalid color. */
		onCenterGuideColorChange: (color: string) => void;
		onCenterGuideAppearanceReset: () => void;
	}

	let {
		showGrid,
		showCenterGuides,
		centerGuideAxes,
		centerGuideAppearance,
		variant = 'docked',
		onGridToggle,
		onCenterGuidesToggle,
		onCenterGuideAxesChange,
		onCenterGuideLineStyleChange,
		onCenterGuideColorChange,
		onCenterGuideAppearanceReset
	}: Props = $props();

	const AXES_LABELS: Record<CenterGuideAxes, () => string> = {
		both: m.centerGuideAxes_both,
		vertical: m.centerGuideAxes_vertical,
		horizontal: m.centerGuideAxes_horizontal
	};
	const LINE_STYLE_LABELS: Record<CenterGuideLineStyle, () => string> = {
		solid: m.centerGuideLineStyle_solid,
		dashed: m.centerGuideLineStyle_dashed
	};
	// Keys that operate a focused control here. The editor binds them to pan,
	// nudge, and clear at the window, and cancels Space, which would keep
	// buttons from activating.
	const CONTROL_KEYS: ReadonlySet<string> = new Set([
		' ',
		'Enter',
		'Delete',
		'Backspace',
		'ArrowUp',
		'ArrowDown',
		'ArrowLeft',
		'ArrowRight'
	]);

	const hexHintId = $props.id();
	/** Text being typed, or `null` when the field simply mirrors the current color. */
	let hexDraft = $state<string | null>(null);
	const isHexInvalid = $derived(hexDraft !== null && parseCenterGuideColor(hexDraft) === null);

	function applyColor(input: string): void {
		const color = parseCenterGuideColor(input);
		if (color !== null) onCenterGuideColorChange(color);
	}

	function handleHexInput(event: Event & { currentTarget: HTMLInputElement }): void {
		hexDraft = event.currentTarget.value;
		applyColor(hexDraft);
	}

	function handleReset(): void {
		hexDraft = null;
		onCenterGuideAppearanceReset();
	}

	function keepControlKeysFromEditor(event: KeyboardEvent): void {
		if (CONTROL_KEYS.has(event.key)) event.stopPropagation();
	}
</script>

{#snippet switchRow(label: string, isOn: boolean, onToggle: () => void, shortcut?: string)}
	<div class="row">
		<span class="row-label">
			{label}
			{#if shortcut}<kbd>{shortcut}</kbd>{/if}
		</span>
		<button
			type="button"
			class="switch"
			class:active={isOn}
			role="switch"
			aria-checked={isOn}
			aria-label={label}
			onclick={onToggle}
		>
			<span class="switch-track"><span class="switch-thumb"></span></span>
		</button>
	</div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="display-settings {variant}" onkeydown={keepControlKeysFromEditor}>
	<section class="group">
		<h3 class="group-title">{m.display_currentTab()}</h3>
		{#if variant === 'touch'}
			{@render switchRow(m.label_showGrid(), showGrid, onGridToggle)}
			{@render switchRow(m.label_centerGuides(), showCenterGuides, onCenterGuidesToggle)}
		{:else}
			{@render switchRow(m.label_showCenterGuides(), showCenterGuides, onCenterGuidesToggle, 'Shift+G')}
		{/if}
		<div class="segments" role="group" aria-label={m.label_centerGuideAxes()}>
			{#each CENTER_GUIDE_AXES as axes (axes)}
				<button
					type="button"
					class="segment"
					aria-pressed={axes === centerGuideAxes}
					onclick={() => onCenterGuideAxesChange(axes)}
				>
					{AXES_LABELS[axes]()}
				</button>
			{/each}
		</div>
	</section>

	<section class="group">
		<div class="row">
			<h3 class="group-title">{m.display_allTabsLine()}</h3>
			<button type="button" class="reset" onclick={handleReset}>
				{m.action_restoreDefaults()}
			</button>
		</div>
		<div class="segments" role="group" aria-label={m.label_centerGuideLineStyle()}>
			{#each CENTER_GUIDE_LINE_STYLES as lineStyle (lineStyle)}
				<button
					type="button"
					class="segment"
					aria-pressed={lineStyle === centerGuideAppearance.lineStyle}
					onclick={() => onCenterGuideLineStyleChange(lineStyle)}
				>
					<span class="line-sample {lineStyle}" aria-hidden="true"></span>
					{LINE_STYLE_LABELS[lineStyle]()}
				</button>
			{/each}
		</div>
		<div class="row">
			<span class="row-label">{m.label_centerGuideColor()}</span>
			<div class="color-inputs">
				<input
					type="color"
					class="color-well"
					aria-label={m.label_centerGuideColor()}
					value={centerGuideAppearance.color.toLowerCase()}
					oninput={(event) => applyColor(event.currentTarget.value)}
				/>
				<input
					type="text"
					class="hex-input"
					aria-label={m.aria_centerGuideColorHex()}
					aria-invalid={isHexInvalid}
					aria-describedby={isHexInvalid ? hexHintId : undefined}
					maxlength="7"
					autocomplete="off"
					autocapitalize="characters"
					spellcheck="false"
					value={hexDraft ?? centerGuideAppearance.color}
					oninput={handleHexInput}
					onblur={() => (hexDraft = null)}
				/>
			</div>
		</div>
		{#if isHexInvalid}
			<p class="hint" id={hexHintId} aria-live="polite">{m.hint_centerGuideColorInvalid()}</p>
		{/if}
	</section>
</div>

<style>
	.display-settings {
		--control-height: 32px;
		--control-font-size: 12px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		font-family: var(--ds-font-body);
		font-size: var(--control-font-size);
		color: var(--ds-text-primary);
	}

	.display-settings.touch {
		--control-height: var(--ds-touch-target-min);
		--control-font-size: 13px;
		gap: 8px;
	}

	.group {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.touch .group {
		gap: 4px;
	}

	.group + .group {
		padding-top: 12px;
		border-top: 1px solid var(--ds-border-subtle);
	}

	.touch .group + .group {
		padding-top: 4px;
	}

	.group-title {
		margin: 0;
		font-size: var(--control-font-size);
		font-weight: 600;
		color: var(--ds-text-secondary);
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: var(--control-height);
	}

	kbd {
		margin-left: 4px;
		font-family: inherit;
		font-size: var(--ds-font-size-sm);
		color: var(--ds-text-tertiary);
	}

	button {
		font-family: inherit;
		font-size: inherit;
		cursor: pointer;
	}

	.switch {
		display: flex;
		align-items: center;
		height: var(--control-height);
		padding: 0;
		border: none;
		background: none;
	}

	.switch-track {
		box-sizing: border-box;
		width: 44px;
		height: 26px;
		padding: 2px;
		border-radius: 13px;
		background: var(--ds-bg-active);
		transition: background 0.15s;
	}

	.switch.active .switch-track {
		background: var(--ds-accent);
	}

	.switch-thumb {
		display: block;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: #ffffff;
		box-shadow: var(--ds-shadow-sm);
		transition: transform 0.15s;
	}

	.switch.active .switch-thumb {
		transform: translateX(18px);
	}

	.segments {
		display: flex;
		gap: 4px;
	}

	.segment {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-width: 0;
		height: var(--control-height);
		padding: 0 4px;
		border: 1px solid var(--ds-border);
		border-radius: 6px;
		background: var(--ds-bg-surface);
		color: var(--ds-text-secondary);
		white-space: nowrap;
	}

	.segment:hover {
		background: var(--ds-bg-hover);
	}

	.segment[aria-pressed='true'] {
		border-color: var(--ds-accent);
		background: var(--ds-accent-subtle);
		color: var(--ds-accent-text);
		font-weight: 600;
	}

	.line-sample {
		width: 24px;
		border-top: 2px solid currentColor;
	}

	.line-sample.dashed {
		border-top-style: dashed;
	}

	.reset {
		height: var(--control-height);
		padding: 0;
		border: none;
		background: none;
		color: var(--ds-accent-text);
		text-decoration: underline;
	}

	.color-inputs {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.color-well {
		width: 44px;
		height: var(--control-height);
		padding: 2px;
		border: 1px solid var(--ds-border);
		border-radius: 6px;
		background: var(--ds-bg-surface);
		cursor: pointer;
	}

	.hex-input {
		box-sizing: border-box;
		width: 92px;
		height: var(--control-height);
		padding: 0 8px;
		border: 1px solid var(--ds-border);
		border-radius: 6px;
		background: var(--ds-bg-surface);
		color: var(--ds-text-primary);
		font-family: inherit;
		font-size: inherit;
	}

	/* iOS Safari zooms the page when a focused field is below 16px. */
	.touch .hex-input {
		width: 108px;
		font-size: 16px;
	}

	.hex-input[aria-invalid='true'] {
		border-color: var(--ds-danger);
	}

	.hint {
		margin: 0;
		color: var(--ds-text-secondary);
	}

	:is(button, input):focus-visible {
		outline: 2px solid var(--ds-accent);
		outline-offset: 1px;
	}
</style>
