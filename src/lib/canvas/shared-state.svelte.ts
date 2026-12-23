import type { ToolType } from './tool-registry';
import type { Color } from './color';
import type { SelectionClipboardData } from './canvas-model';
import { DEFAULT_CENTER_GUIDE_APPEARANCE, type CenterGuideAppearance } from './center-guides';

export class SharedState {
	activeTool = $state<ToolType>('pencil');
	foregroundColor = $state<Color>({ r: 0, g: 0, b: 0, a: 255 });
	backgroundColor = $state<Color>({ r: 255, g: 255, b: 255, a: 255 });
	recentColors = $state<string[]>([]);
	pixelPerfect = $state<boolean>(true);
	centerGuideAppearance = $state<CenterGuideAppearance>(DEFAULT_CENTER_GUIDE_APPEARANCE);
	selectionClipboard = $state<SelectionClipboardData | null>(null);
}
