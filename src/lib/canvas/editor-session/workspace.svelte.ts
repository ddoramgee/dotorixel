import { firstAvailableNumberAcrossLocales, documentName, type AutomaticNames } from '../automatic-names';
import type { Color } from '../color';
import type { Document, ResizeAnchor, SelectionClipboardData } from '../canvas-model';
import type { ViewportData } from '../viewport';
import {
	DEFAULT_CENTER_GUIDE_APPEARANCE,
	type CenterGuideAppearance,
	type CenterGuideLineStyle
} from '../center-guides';
import type { ToolType } from '../tool-registry';
import { isValidToolType } from '../tool-registry';
import { SharedState } from '../shared-state.svelte';
import type {
	WorkspaceSaveSource,
	WorkspaceSnapshot,
	TabSnapshot,
	ReferenceLayerSnapshot
} from '../workspace-snapshot';
import { documentFromLayerSource, singleLayerDocument } from '../wasm-backend';
import { References } from '$lib/reference-images/references.svelte';
import type { DirtyNotifier } from './dirty-notifier';
import { TabState } from './tab-state.svelte';
import type { FrameScheduler } from './playback-controller.svelte';

export interface WorkspaceDeps {
	readonly notifier: DirtyNotifier;
	readonly keyboard: { readonly getShiftHeld: () => boolean };
	readonly gridColor?: string;
	readonly restored?: WorkspaceSnapshot;
	readonly initialForegroundColor?: Color;
	/** Animation-frame clock forwarded to each tab's playback; defaults to the browser's rAF. */
	readonly frameScheduler?: FrameScheduler;
}

/**
 * Config passed to `createTab` / `addTab` callers. `createTab` bakes in the
 * workspace's ambient deps (shared, keyboard, notifier) so callers
 * only need to describe the document.
 */
export interface CreateTabConfig extends AutomaticNames {
	readonly documentId?: string;
	readonly name?: string;
	readonly document?: Document;
	readonly referenceLayerBlobs?: ReadonlyMap<string, Blob>;
	readonly viewport?: ViewportData;
	readonly canvasWidth?: number;
	readonly canvasHeight?: number;
}

export interface OpenDocumentInput {
	readonly id: string;
	readonly name: string;
	readonly width: number;
	readonly height: number;
	readonly pixels: Uint8Array;
}

function referenceLayerBlobsFromSnapshot(tabSnap: TabSnapshot): Map<string, Blob> {
	return new Map(
		tabSnap.layers
			.filter((layer): layer is ReferenceLayerSnapshot => layer.kind === 'reference')
			.map((layer) => [layer.id, layer.sourceBlob])
	);
}

function copySelectionClipboard(
	clipboard: SelectionClipboardData | null | undefined
): SelectionClipboardData | null {
	return clipboard
		? {
				pixels: clipboard.pixels.slice(),
				width: clipboard.width,
				height: clipboard.height
			}
		: null;
}

/**
 * Workspace owns the tab collection, the single `SharedState` instance, and
 * the editor-session `DirtyNotifier` port. All tabs see the same `SharedState`
 * by reference — mutating it is immediately visible everywhere.
 *
 * Auto-emits `DirtyNotifier` calls on tab lifecycle events (`addTab`,
 * `openDocument`, `openSnapshot`, `closeTab`); `openSnapshot` reopens an
 * already-stored document, so it marks only the workspace dirty. The
 * shared-setting setters (`setActiveTool`, `setForegroundColor`,
 * `setBackgroundColor`, `togglePixelPerfect`, `swapColors`) mark the workspace
 * dirty without marking the active document; `setActiveTool` still marks it
 * when switching tools commits a Floating Selection. Hydration from a saved
 * snapshot does NOT emit — restoring is not a user mutation.
 */
export class Workspace {
	readonly shared: SharedState;
	readonly references: References;
	tabs = $state<TabState[]>([]);
	activeIndex = $state(0);

	#notifier: DirtyNotifier;
	#keyboard: { readonly getShiftHeld: () => boolean };
	#gridColor?: string;
	#frameScheduler?: FrameScheduler;

	get activeTab(): TabState {
		return this.tabs[this.activeIndex];
	}

	constructor(deps: WorkspaceDeps) {
		this.#notifier = deps.notifier;
		this.#keyboard = deps.keyboard;
		this.#gridColor = deps.gridColor;
		this.#frameScheduler = deps.frameScheduler;
		this.shared = new SharedState();
		const restoredRefs = deps.restored?.references
			? Object.fromEntries(
					Object.entries(deps.restored.references).map(([id, refs]) => [id, [...refs]])
				)
			: undefined;
		const restoredWindowStates = deps.restored?.displayStates
			? Object.fromEntries(
					Object.entries(deps.restored.displayStates).map(([id, states]) => [id, [...states]])
				)
			: undefined;
		this.references = new References({
			notifier: deps.notifier,
			restored: restoredRefs,
			restoredWindowStates
		});

		if (deps.restored) {
			this.#hydrate(deps.restored);
		} else {
			if (deps.initialForegroundColor) {
				this.shared.foregroundColor = deps.initialForegroundColor;
			}
			this.addTab();
		}
	}

	/**
	 * Construct a `TabState` with the workspace's ambient deps baked in.
	 * Does NOT insert it into `tabs` or emit dirty — `addTab` / `openDocument`
	 * handle the lifecycle side. Exposed so restore hydration can build tabs
	 * without duplicating the dep-injection boilerplate.
	 */
	createTab(config: CreateTabConfig = {}): TabState {
		const documentId = config.documentId ?? `doc-${crypto.randomUUID()}`;
		const untitledNumber = config.name === undefined
			? firstAvailableNumberAcrossLocales('document', 1, this.tabs.map((tab) => tab.name))
			: config.untitledNumber;
		const name = documentName({ name: config.name ?? '', untitledNumber });
		return new TabState({
			shared: this.shared,
			keyboard: this.#keyboard,
			notifier: this.#notifier,
			documentId,
			name,
			untitledNumber,
			automaticLayerNames: config.automaticLayerNames,
			document: config.document,
			referenceLayerBlobs: config.referenceLayerBlobs,
			viewport: config.viewport,
			canvasWidth: config.canvasWidth,
			canvasHeight: config.canvasHeight,
			gridColor: this.#gridColor,
			frameScheduler: this.#frameScheduler
		});
	}

	addTab(): TabState {
		this.#stopOutgoingPlayback(this.tabs.length);
		const tab = this.createTab();
		this.tabs.push(tab);
		this.activeIndex = this.tabs.length - 1;
		this.#notifier.markDirty(tab.documentId);
		return tab;
	}

	openDocument(doc: OpenDocumentInput): TabState {
		this.#stopOutgoingPlayback(this.tabs.length);
		const document = singleLayerDocument(doc.width, doc.height, doc.pixels);
		const tab = this.createTab({
			documentId: doc.id,
			name: doc.name,
			document
		});
		this.tabs.push(tab);
		this.activeIndex = this.tabs.length - 1;
		this.#notifier.markDirty(tab.documentId);
		return tab;
	}

	/**
	 * Opens a tab from a snapshot of an already-persisted document record (the
	 * My Works reopen path). Only the workspace record changes — tab order and the
	 * reset viewport — so the document record is not rewritten and its
	 * `updatedAt` / saved-list position stay as they were. Content that has no
	 * stored record yet must go through `addTab` / `openDocument` instead.
	 */
	openSnapshot(tabSnap: TabSnapshot): TabState {
		this.#stopOutgoingPlayback(this.tabs.length);
		const tab = this.createTab({
			documentId: tabSnap.id,
			name: tabSnap.name,
			untitledNumber: tabSnap.untitledNumber,
			automaticLayerNames: tabSnap.automaticLayerNames,
			document: documentFromLayerSource(tabSnap),
			referenceLayerBlobs: referenceLayerBlobsFromSnapshot(tabSnap),
			viewport: tabSnap.viewport
		});
		this.tabs.push(tab);
		this.activeIndex = this.tabs.length - 1;
		this.#notifier.markWorkspaceDirty();
		return tab;
	}

	closeTab(index: number): void {
		if (this.tabs.length <= 1) return;
		const removed = this.tabs[index];
		removed.stopPlayback(); // discard the closed tab's transient playback clock
		this.tabs.splice(index, 1);
		if (index === this.activeIndex) {
			this.activeIndex = Math.min(index, this.tabs.length - 1);
		} else if (index < this.activeIndex) {
			this.activeIndex--;
		}
		this.#notifier.notifyTabRemoved(removed.documentId);
	}

	setActiveTab(index: number): void {
		this.#stopOutgoingPlayback(index);
		this.activeIndex = index;
	}

	/**
	 * Discards the currently-active tab's transient playback before a different
	 * tab becomes active. A tab is only ever active while playing and a
	 * newly-activated tab always starts stopped, so every activation path
	 * (select, add, open) must stop the outgoing tab's clock — otherwise it keeps
	 * ticking in the background. No-op when the active tab is unchanged.
	 */
	#stopOutgoingPlayback(nextIndex: number): void {
		if (nextIndex !== this.activeIndex) {
			this.activeTab.stopPlayback();
		}
	}

	setActiveTool(tool: ToolType): void {
		if (this.shared.activeTool !== tool) {
			this.activeTab.commitFloatingSelection();
		}
		this.shared.activeTool = tool;
		this.#notifier.markWorkspaceDirty();
	}

	setForegroundColor(color: Color): void {
		this.shared.foregroundColor = color;
		this.#notifier.markWorkspaceDirty();
	}

	setBackgroundColor(color: Color): void {
		this.shared.backgroundColor = color;
		this.#notifier.markWorkspaceDirty();
	}

	togglePixelPerfect(): void {
		this.shared.pixelPerfect = !this.shared.pixelPerfect;
		this.#notifier.markWorkspaceDirty();
	}

	setCenterGuideLineStyle(lineStyle: CenterGuideLineStyle): void {
		this.#setCenterGuideAppearance({ ...this.shared.centerGuideAppearance, lineStyle });
	}

	/** Sets the guide color of every tab. `color` must be uppercase `#RRGGBB`. */
	setCenterGuideColor(color: string): void {
		this.#setCenterGuideAppearance({ ...this.shared.centerGuideAppearance, color });
	}

	/** Restores the default guide style and color, leaving each tab's visibility and axes alone. */
	resetCenterGuideAppearance(): void {
		this.#setCenterGuideAppearance(DEFAULT_CENTER_GUIDE_APPEARANCE);
	}

	#setCenterGuideAppearance(appearance: CenterGuideAppearance): void {
		this.shared.centerGuideAppearance = appearance;
		this.#notifier.markWorkspaceDirty();
	}

	swapColors(): void {
		const temp = this.shared.foregroundColor;
		this.shared.foregroundColor = this.shared.backgroundColor;
		this.shared.backgroundColor = temp;
		this.#notifier.markWorkspaceDirty();
	}

	setSelectionClipboard(value: SelectionClipboardData | null): void {
		this.shared.selectionClipboard = copySelectionClipboard(value);
		this.#notifier.markDirty(this.activeTab.documentId);
	}

	copySelection(): void {
		const selection = this.activeTab.selectionClipboardSnapshot();
		if (!selection) return;
		this.setSelectionClipboard(selection);
	}

	cutSelection(): void {
		if (this.activeTab.floatingSelectionOffset) {
			this.activeTab.commitFloatingSelection();
		}
		const cut = this.activeTab.selectionCutSnapshot();
		if (!cut) return;

		this.setSelectionClipboard(cut.clipboard);
		if (cut.shouldClearPixels) {
			this.activeTab.clearMarqueePixels();
		}
	}

	pasteSelectionClipboard(): void {
		const clipboard = this.shared.selectionClipboard;
		if (!clipboard) return;
		this.activeTab.pasteSelectionClipboard(clipboard);
	}

	setActiveResizeAnchor(anchor: ResizeAnchor): void {
		// Resize anchor is a transient per-tab UI parameter; not persistable.
		this.activeTab.resizeAnchor = anchor;
	}

	toSnapshot(): WorkspaceSnapshot {
		return { ...this.#snapshotSettings(), tabs: this.tabs.map((tab) => tab.toSnapshot()) };
	}

	/** Consume immediately so the requested documents and settings reflect the same edit. */
	toSaveSource(): WorkspaceSaveSource {
		return {
			...this.#snapshotSettings(),
			tabs: this.tabs.map((tab) => ({
				id: tab.documentId,
				viewport: tab.viewport,
				toSnapshot: tab.toSnapshot
			}))
		};
	}

	#snapshotSettings(): Omit<WorkspaceSnapshot, 'tabs'> {
		return {
			activeTabIndex: this.activeIndex,
			sharedState: {
				activeTool: this.shared.activeTool,
				foregroundColor: { ...this.shared.foregroundColor },
				backgroundColor: { ...this.shared.backgroundColor },
				recentColors: [...this.shared.recentColors],
				pixelPerfect: this.shared.pixelPerfect,
				selectionClipboard: copySelectionClipboard(this.shared.selectionClipboard),
				centerGuideAppearance: { ...this.shared.centerGuideAppearance }
			},
			references: this.references.toSnapshot(),
			displayStates: this.references.windowStatesSnapshot()
		};
	}

	#hydrate(snapshot: WorkspaceSnapshot): void {
		const tool = snapshot.sharedState.activeTool;
		this.shared.activeTool = isValidToolType(tool) ? tool : 'pencil';
		this.shared.foregroundColor = { ...snapshot.sharedState.foregroundColor };
		this.shared.backgroundColor = { ...snapshot.sharedState.backgroundColor };
		this.shared.recentColors = [...snapshot.sharedState.recentColors];
		this.shared.pixelPerfect = snapshot.sharedState.pixelPerfect ?? true;
		this.shared.centerGuideAppearance =
			snapshot.sharedState.centerGuideAppearance ?? DEFAULT_CENTER_GUIDE_APPEARANCE;
		this.shared.selectionClipboard = copySelectionClipboard(
			snapshot.sharedState.selectionClipboard
		);

		for (const tabSnap of snapshot.tabs) {
			const tab = this.createTab({
				documentId: tabSnap.id,
				name: tabSnap.name,
				untitledNumber: tabSnap.untitledNumber,
				automaticLayerNames: tabSnap.automaticLayerNames,
				document: documentFromLayerSource(tabSnap),
				referenceLayerBlobs: referenceLayerBlobsFromSnapshot(tabSnap),
				viewport: tabSnap.viewport
			});
			this.tabs.push(tab);
		}

		this.activeIndex = Math.max(0, Math.min(snapshot.activeTabIndex, this.tabs.length - 1));
	}
}
