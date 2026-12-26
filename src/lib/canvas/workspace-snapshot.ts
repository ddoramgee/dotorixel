import type { AutomaticNames } from '$lib/canvas/automatic-names';
import type { ViewportData } from './viewport';
import type { SelectionClipboardData } from './canvas-model';
import type { CenterGuideAppearance } from './center-guides';
import type { ReferenceImage } from '$lib/reference-images/reference-image-types';
import type { ReferenceWindowState } from '$lib/reference-images/reference-window-state-types';
import type {
	FrameRecord,
	MarqueeRecord,
	PixelLayerRecordV6,
	ReferenceLayerRecord
} from '$lib/session/session-storage-types';

export interface ReferenceLayerSnapshot extends ReferenceLayerRecord {
	readonly sourceRgba: Uint8Array;
}

// A Pixel Layer snapshot carries one Cel per frame; the Reference Layer is
// frame-independent. This mirrors the V6 document record so SessionPersistence
// maps the two with minimal translation.
export type LayerSnapshot = PixelLayerRecordV6 | ReferenceLayerSnapshot;

export interface SharedStateSnapshot {
	readonly activeTool: string;
	readonly foregroundColor: { r: number; g: number; b: number; a: number };
	readonly backgroundColor: { r: number; g: number; b: number; a: number };
	readonly recentColors: readonly string[];
	/**
	 * Undefined on snapshots produced before this field existed. Hydration
	 * should treat absence as "use the default (ON)".
	 */
	readonly pixelPerfect?: boolean;
	/**
	 * Undefined on snapshots produced before this field existed. Hydration
	 * should treat absence as "empty clipboard".
	 */
	readonly selectionClipboard?: SelectionClipboardData | null;
	/**
	 * Undefined on snapshots produced before this field existed. Hydration
	 * should treat absence as the default appearance.
	 */
	readonly centerGuideAppearance?: CenterGuideAppearance;
}

/**
 * Plain-data snapshot of the entire workspace, suitable for persistence.
 * Contains no class instances, no reactive proxies — just serializable data.
 *
 * The sharedState nesting mirrors the IndexedDB WorkspaceRecord shape,
 * keeping the mapping in SessionPersistence straightforward.
 */
export interface WorkspaceSnapshot {
	readonly tabs: readonly TabSnapshot[];
	readonly activeTabIndex: number;
	readonly sharedState: SharedStateSnapshot;
	/**
	 * Per-doc reference images. Undefined on snapshots produced before this
	 * field existed; hydration should treat absence as "empty map".
	 */
	readonly references?: Readonly<Record<string, readonly ReferenceImage[]>>;
	/**
	 * Per-doc Reference Window States. Undefined on snapshots produced before
	 * this field existed; hydration should treat absence as "empty map". The
	 * field name mirrors the persisted `displayStates` storage key.
	 */
	readonly displayStates?: Readonly<Record<string, readonly ReferenceWindowState[]>>;
}

/**
 * Input to a synchronous save submission. A live tab exposes its viewport
 * immediately but defers copying its document until selected for writing.
 * Only a full WorkspaceSnapshot can be restored.
 */
export interface WorkspaceSaveSource extends Omit<WorkspaceSnapshot, 'tabs'> {
	readonly tabs: readonly (TabSnapshot | LiveTabSource)[];
}

interface LiveTabSource {
	readonly id: string;
	readonly viewport: ViewportData;
	readonly toSnapshot: () => TabSnapshot;
}

export interface TabSnapshot extends AutomaticNames {
	readonly id: string;
	readonly name: string;
	readonly width: number;
	readonly height: number;
	/**
	 * Undefined on snapshots produced before Marquee persistence. Hydration
	 * should treat absence as "no Marquee".
	 */
	readonly marquee?: MarqueeRecord | null;
	readonly layers: readonly LayerSnapshot[];
	/** The frame axis in order; always non-empty (a Document has ≥ 1 frame). */
	readonly frames: readonly FrameRecord[];
	readonly activeFrameId: string;
	readonly activeLayerId: string;
	readonly nextLayerNumber: number;
	readonly timelinePanelCollapsed: boolean;
	readonly viewport: ViewportData;
}
