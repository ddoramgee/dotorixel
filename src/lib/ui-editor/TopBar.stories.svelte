<script module>
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import TopBar from './TopBar.svelte';

	const { Story } = defineMeta({});
</script>

<Story name="Default">
	<TopBar
		zoomPercent={800}
		showGrid={true}
		showCenterGuides={true}
		isExportOpen={false}
		canvasWidth={16}
		canvasHeight={16}
		onZoomIn={() => {}}
		onZoomOut={() => {}}
		onZoomReset={() => {}}
		onFit={() => {}}
		onGridToggle={() => {}}
		onCenterGuidesToggle={() => {}}
		pixelPerfect={true}
		pixelPerfectDisabled={false}
		onPixelPerfectToggle={() => {}}
		onExportToggle={() => {}}
		onExportConfirm={() => {}}
		onBrowseSavedWork={() => {}}
		onOpenReferences={() => {}}
		onGuideSettingsToggle={() => {}}
	>
		{#snippet guideSettings()}{/snippet}
	</TopBar>
</Story>

<Story name="GridOff">
	<TopBar
		zoomPercent={100}
		showGrid={false}
		showCenterGuides={false}
		isExportOpen={false}
		canvasWidth={32}
		canvasHeight={32}
		onZoomIn={() => {}}
		onZoomOut={() => {}}
		onZoomReset={() => {}}
		onFit={() => {}}
		onGridToggle={() => {}}
		onCenterGuidesToggle={() => {}}
		pixelPerfect={true}
		pixelPerfectDisabled={false}
		onPixelPerfectToggle={() => {}}
		onExportToggle={() => {}}
		onExportConfirm={() => {}}
		onBrowseSavedWork={() => {}}
		onOpenReferences={() => {}}
		onGuideSettingsToggle={() => {}}
	>
		{#snippet guideSettings()}{/snippet}
	</TopBar>
</Story>
