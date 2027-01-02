// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openSession, type SessionHandle } from './session';
import { corruptHead } from './storage-fixtures';
import { SessionRecoveryError } from './session-recovery';
import { SessionStorage } from './session-storage';
import type { Color } from '$lib/canvas/color';
import type { ViewportData } from '$lib/canvas/viewport';
import type { TabState } from '$lib/canvas/editor-session/tab-state.svelte';
import type { Workspace } from '$lib/canvas/editor-session/workspace.svelte';
import { TabViewportLayout } from '$lib/canvas/editor-session/tab-viewport-layout';

function setPixel(tab: TabState, x: number, y: number, color: Color) {
	tab.shared.foregroundColor = color;
	tab.shared.activeTool = 'pencil';
	tab.drawStart(0, 'mouse');
	tab.draw({ x, y }, null);
	tab.drawEnd();
}

describe('openSession', () => {
	afterEach(() => {
		indexedDB.deleteDatabase('dotorixel-studio');
	});

	it('returns a workspace with one default tab when no prior session exists', async () => {
		const { workspace, session } = await openSession({
			gridColor: '#ECE5D9'
		});

		expect(workspace.tabs).toHaveLength(1);
		expect(workspace.activeIndex).toBe(0);

		session.dispose();
	});

	it.each(['first write', 'existing'])('keeps the warning after a failed deletion until the delete actually commits (%s)', async state => {
		const notify = vi.fn();
		const { workspace, session } = await openSession({ onSaveProblemChange: notify });
		try {
			const id = workspace.addTab().documentId;
			if (state === 'existing') {
				await session.flush();
				session.markDirty(id);
			}
			const error = new DOMException('Storage full', 'QuotaExceededError');
			vi.spyOn(SessionStorage.prototype, 'writeSession').mockRejectedValueOnce(error);
			await expect(session.flush()).rejects.toBe(error);
			workspace.closeTab(1);
			vi.spyOn(SessionStorage.prototype, 'deleteDocument').mockRejectedValueOnce(error);
			await expect(session.deleteDocument(id)).rejects.toBe(error);
			await session.flush();
			expect(notify.mock.calls).toEqual([['quota']]);
			await session.deleteDocument(id);
			expect(notify.mock.calls).toEqual([['quota'], [null]]);
		} finally {
			session.dispose();
			vi.restoreAllMocks();
		}
	});

	it('submits the surviving edit and tab order before discard completion is delivered', async () => {
		const { workspace, session } = await openSession({});
		const storage = await SessionStorage.open();
		try {
			const first = workspace.activeTab;
			const second = workspace.addTab();
			setPixel(second, 0, 0, { r: 12, g: 34, b: 56, a: 255 });
			await session.flush();
			await session.saveDocumentAs(second.documentId, second.name);
			second.undo();
			const discard = session.discardTab(first.documentId, () => workspace.closeTab(0));
			const nextRead = storage.getWorkspace();
			const body = storage.getDocument(second.documentId);
			await discard;
			expect((await nextRead)?.tabOrder).toEqual([second.documentId]);
			const survivor = await body;
			expect(survivor?.saved).toBe(true);
			const layer = survivor?.layers[0];
			expect(layer?.kind === 'pixel' && layer.cels[0].pixels[3]).toBe(0);
		} finally {
			storage.close();
			session.dispose();
		}
	});

	it('an exit during a rejected discard still stores the open tab and its pixels', async () => {
		const { workspace, session } = await openSession({});
		try {
			const tab = workspace.addTab();
			const color = { r: 12, g: 34, b: 56, a: 255 };
			setPixel(tab, 0, 0, color);
			await session.flush();
			tab.undo();
			await session.flush();
			tab.redo();
			const error = new Error('Delete failed');
			vi.spyOn(SessionStorage.prototype, 'deleteDocument').mockRejectedValueOnce(error);
			const discard = session.discardTab(tab.documentId, () => workspace.closeTab(1));
			const exit = session.flush('exit');
			await expect(discard).rejects.toBe(error);
			await exit;
			expect(workspace.activeTab).toBe(tab);
			const restored = await openSession({});
			try {
				expect(restored.workspace.activeTab.documentId).toBe(tab.documentId);
				const pixels = restored.workspace.activeTab.document.composite();
				expect(Array.from(pixels.slice(0, 4))).toEqual([12, 34, 56, 255]);
			} finally {
				restored.session.dispose();
			}
		} finally {
			session.dispose();
			vi.restoreAllMocks();
		}
	});

	it.each(['first write', 'existing'])('discard leaves the other failed tab pending until its own save succeeds (%s)', async state => {
		const notify = vi.fn();
		const { workspace, session } = await openSession({ onSaveProblemChange: notify });
		try {
			const firstId = workspace.activeTab.documentId;
			const secondId = workspace.addTab().documentId;
			if (state === 'existing') {
				await session.flush();
				session.markDirty(secondId);
			}
			session.markDirty(firstId);
			const quota = new DOMException('Storage full', 'QuotaExceededError');
			const writes = vi.spyOn(SessionStorage.prototype, 'writeSession')
				.mockRejectedValueOnce(quota)
				.mockRejectedValueOnce(quota);
			await expect(session.flush()).rejects.toBe(quota);
			await session.discardTab(secondId, () => workspace.closeTab(1));
			expect(notify.mock.calls).toEqual([['quota']]);
			expect(workspace.tabs).toHaveLength(1);
			await session.flush();
			expect(writes.mock.calls.at(-1)?.[1].map(doc => doc.id)).toEqual([firstId]);
			expect(notify.mock.calls).toEqual([['quota'], [null]]);
		} finally {
			session.dispose();
			vi.restoreAllMocks();
		}
	});

	it('restores both untouched tabs when a second tab is added before the first save', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const { workspace, session } = await openSession({});
			const firstDocumentId = workspace.activeTab.documentId;
			let secondDocumentId: string;
			try {
				secondDocumentId = workspace.addTab().documentId;
				await session.flush();
			} finally {
				session.dispose();
			}

			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.tabs.map((tab) => tab.documentId)).toEqual([
					firstDocumentId,
					secondDocumentId
				]);
				expect(restored.activeTab.documentId).toBe(secondDocumentId);
			} finally {
				restoredSession.dispose();
			}
		} finally {
			vi.useRealTimers();
		}
	});

	describe('shared settings in a workspace with two saved documents', () => {
		const OLDER_SAVE_TIME = new Date('2026-01-01T00:00:00Z');
		const NEWER_SAVE_TIME = new Date('2026-01-02T00:00:00Z');
		const EDIT_TIME = new Date('2026-01-03T00:00:00Z');
		const PICKED_FOREGROUND: Color = { r: 12, g: 34, b: 56, a: 255 };
		const PICKED_BACKGROUND: Color = { r: 200, g: 100, b: 50, a: 255 };

		const SAMPLE_FOREGROUND_AT = { x: 2, y: 0 };
		const SAMPLE_BACKGROUND_AT = { x: 3, y: 0 };
		const INITIAL_FOREGROUND: Color = { r: 0, g: 0, b: 0, a: 255 };
		const INITIAL_BACKGROUND: Color = { r: 255, g: 255, b: 255, a: 255 };

		async function openWithTwoSavedDocuments() {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
			vi.setSystemTime(OLDER_SAVE_TIME);
			const { workspace, input, session } = await openSession({});
			const olderId = workspace.activeTab.documentId;
			setPixel(workspace.activeTab, SAMPLE_FOREGROUND_AT.x, SAMPLE_FOREGROUND_AT.y, PICKED_FOREGROUND);
			setPixel(workspace.activeTab, SAMPLE_BACKGROUND_AT.x, SAMPLE_BACKGROUND_AT.y, PICKED_BACKGROUND);
			workspace.setForegroundColor(INITIAL_FOREGROUND);
			workspace.setBackgroundColor(INITIAL_BACKGROUND);
			await session.flush();
			await session.saveDocumentAs(olderId, 'Older');

			vi.setSystemTime(NEWER_SAVE_TIME);
			const newerId = workspace.addTab().documentId;
			await session.flush();
			await session.saveDocumentAs(newerId, 'Newer');

			workspace.setActiveTab(0);
			vi.setSystemTime(EDIT_TIME);
			return { workspace, input, session, olderId, newerId };
		}

		function changeEverySharedSetting(workspace: Workspace) {
			workspace.setForegroundColor(PICKED_BACKGROUND);
			workspace.setBackgroundColor(PICKED_FOREGROUND);
			workspace.swapColors();
			workspace.setActiveTool('line');
			workspace.togglePixelPerfect();
		}

		async function savedListOrder(session: SessionHandle) {
			return (await session.getAllSavedDocuments()).map((doc) => ({
				id: doc.id,
				updatedAt: doc.updatedAt.getTime()
			}));
		}

		afterEach(() => {
			vi.useRealTimers();
		});

		it('reads no Cel pixels for settings and skips the untouched tab when a stroke commits', async () => {
			const { workspace, session } = await openWithTwoSavedDocuments();
			const [older, newer] = workspace.tabs;
			const olderRead = vi.spyOn(older.document, 'cel_pixels_at');
			const newerRead = vi.spyOn(newer.document, 'cel_pixels_at');
			try {
				workspace.setForegroundColor(PICKED_FOREGROUND);
				await session.flush();
				expect(olderRead).not.toHaveBeenCalled();
				expect(newerRead).not.toHaveBeenCalled();

				setPixel(older, 0, 0, PICKED_FOREGROUND);
				await session.flush();
				expect(olderRead).toHaveBeenCalled();
				expect(newerRead).not.toHaveBeenCalled();
			} finally {
				olderRead.mockRestore();
				newerRead.mockRestore();
				session.dispose();
			}
		});

		it('keeps both modification times and the list order when only settings change on the older document', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			const initialPixelPerfect = workspace.shared.pixelPerfect;
			try {
				changeEverySharedSetting(workspace);
				await session.flush();

				expect(await savedListOrder(session)).toEqual([
					{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() },
					{ id: olderId, updatedAt: OLDER_SAVE_TIME.getTime() }
				]);
			} finally {
				session.dispose();
			}

			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.activeTab.documentId).toBe(olderId);
				expect(restored.shared.foregroundColor).toEqual(PICKED_FOREGROUND);
				expect(restored.shared.backgroundColor).toEqual(PICKED_BACKGROUND);
				expect(restored.shared.activeTool).toBe('line');
				expect(restored.shared.pixelPerfect).toBe(!initialPixelPerfect);
			} finally {
				restoredSession.dispose();
			}
		});

		it.each([
			['toggleGrid', 'showGrid'],
			['toggleOnionSkin', 'showOnionSkin']
		] as const)('%s persists without reordering saved documents or changing timestamps', async (toggle, flag) => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			const tab = workspace.activeTab;
			const initial = tab.viewport[flag];
			try {
				await session.flush();
				tab[toggle]();
				await session.flush();
				expect(await savedListOrder(session)).toEqual([
					{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() },
					{ id: olderId, updatedAt: OLDER_SAVE_TIME.getTime() }
				]);
			} finally {
				session.dispose();
			}

			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.activeTab.documentId).toBe(olderId);
				expect(restored.activeTab.viewport[flag]).toBe(!initial);
				expect(restored.tabs[1].viewport[flag]).toBe(initial);
			} finally {
				restoredSession.dispose();
			}
		});

		it('restores center guides after guide-only edits, keeping modification times and list order', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			try {
				workspace.tabs[0].showCenterGuideAxes('vertical');
				workspace.tabs[1].showCenterGuideAxes('horizontal');
				workspace.tabs[1].toggleCenterGuides();
				workspace.setCenterGuideLineStyle('dashed');
				workspace.setCenterGuideColor('#112233');
				await session.flush();

				expect(await savedListOrder(session)).toEqual([
					{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() },
					{ id: olderId, updatedAt: OLDER_SAVE_TIME.getTime() }
				]);
			} finally {
				session.dispose();
			}

			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.tabs[0].viewport).toMatchObject({
					showCenterGuides: true,
					centerGuideAxes: 'vertical'
				});
				expect(restored.tabs[1].viewport).toMatchObject({
					showCenterGuides: false,
					centerGuideAxes: 'horizontal'
				});
				expect(restored.shared.centerGuideAppearance).toEqual({
					lineStyle: 'dashed',
					color: '#112233'
				});
			} finally {
				restoredSession.dispose();
			}
		});

		it('refreshes only the drawn document when a brush edit and guide edits share a save cycle', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			try {
				workspace.tabs[1].toggleCenterGuides();
				workspace.setCenterGuideColor('#112233');
				setPixel(workspace.tabs[0], 5, 5, PICKED_FOREGROUND);
				await session.flush();

				expect(await savedListOrder(session)).toEqual([
					{ id: olderId, updatedAt: EDIT_TIME.getTime() },
					{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() }
				]);
			} finally {
				session.dispose();
			}
		});

		it('reopens a saved work with guides off on both axes, keeping the shared style and color', async () => {
			const { workspace, session, olderId } = await openWithTwoSavedDocuments();
			try {
				workspace.activeTab.showCenterGuideAxes('vertical');
				workspace.setCenterGuideColor('#112233');

				const reopened = await reopenOlderFromSavedWorks(workspace, session, olderId);

				expect(reopened.viewport).toMatchObject({
					showCenterGuides: false,
					centerGuideAxes: 'both'
				});
				expect(workspace.shared.centerGuideAppearance.color).toBe('#112233');
			} finally {
				session.dispose();
			}
		});

		it('keeps a drawing and settings changed in the same save cycle, and refreshes only the drawn document', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			const drawColor: Color = { r: 255, g: 0, b: 0, a: 255 };
			try {
				workspace.activeTab.toggleGrid();
				workspace.activeTab.toggleOnionSkin();
				setPixel(workspace.activeTab, 0, 0, drawColor);
				changeEverySharedSetting(workspace);
				await session.flush();

				expect(await savedListOrder(session)).toEqual([
					{ id: olderId, updatedAt: EDIT_TIME.getTime() },
					{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() }
				]);
			} finally {
				session.dispose();
			}

			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.tabs[0].viewport).toMatchObject({ showGrid: false, showOnionSkin: true });
				const pixels = restored.tabs[0].document.composite();
				expect(Array.from(pixels.slice(0, 4))).toEqual([255, 0, 0, 255]);
				expect(restored.shared.foregroundColor).toEqual(PICKED_FOREGROUND);
				expect(restored.shared.backgroundColor).toEqual(PICKED_BACKGROUND);
				expect(restored.shared.activeTool).toBe('line');
			} finally {
				restoredSession.dispose();
			}
		});

		function pickWithEyedropperTool(tab: TabState, at: { x: number; y: number }, button: number) {
			tab.shared.activeTool = 'eyedropper';
			tab.drawStart(button, 'mouse');
			tab.draw(at, null);
			tab.drawEnd();
		}

		async function expectPickedColorsRestored(olderId: string) {
			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.activeTab.documentId).toBe(olderId);
				expect(restored.shared.foregroundColor).toEqual(PICKED_FOREGROUND);
				expect(restored.shared.backgroundColor).toEqual(PICKED_BACKGROUND);
			} finally {
				restoredSession.dispose();
			}
		}

		const UNCHANGED_ORDER = (olderId: string, newerId: string) => [
			{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() },
			{ id: olderId, updatedAt: OLDER_SAVE_TIME.getTime() }
		];

		it('keeps both modification times and the list order when the Eyedropper tool only picks colors from the older document', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			try {
				pickWithEyedropperTool(workspace.activeTab, SAMPLE_FOREGROUND_AT, 0);
				pickWithEyedropperTool(workspace.activeTab, SAMPLE_BACKGROUND_AT, 2);
				vi.advanceTimersByTime(3000);
				await session.flush();

				expect(await savedListOrder(session)).toEqual(UNCHANGED_ORDER(olderId, newerId));
			} finally {
				session.dispose();
			}
			await expectPickedColorsRestored(olderId);
		});

		it('keeps both modification times and the list order when the Alt temporary eyedropper only picks colors', async () => {
			const { workspace, input, session, olderId, newerId } = await openWithTwoSavedDocuments();
			workspace.setActiveTool('pencil');
			await session.flush();
			const altDown = new KeyboardEvent('keydown', { code: 'AltLeft' });
			const altUp = new KeyboardEvent('keyup', { code: 'AltLeft' });
			try {
				for (const [at, button] of [
					[SAMPLE_FOREGROUND_AT, 0],
					[SAMPLE_BACKGROUND_AT, 2]
				] as const) {
					input.handleKeyDown(altDown);
					expect(workspace.shared.activeTool).toBe('eyedropper');
					input.handleDrawStart(button, 'mouse');
					input.handleDraw(at, null);
					input.handleDrawEnd();
					input.handleKeyUp(altUp);
				}
				expect(workspace.shared.activeTool).toBe('pencil');
				vi.advanceTimersByTime(3000);
				await session.flush();

				expect(await savedListOrder(session)).toEqual(UNCHANGED_ORDER(olderId, newerId));
			} finally {
				session.dispose();
			}
			await expectPickedColorsRestored(olderId);
		});

		it('keeps both modification times and the list order when a touch long-press only samples colors', async () => {
			const { workspace, input, session, olderId, newerId } = await openWithTwoSavedDocuments();
			workspace.setActiveTool('pencil');
			await session.flush();
			try {
				expect(input.handleSampleStart(SAMPLE_FOREGROUND_AT, 0, 'touch')).toBe(true);
				input.handleSampleEnd();
				expect(input.handleSampleStart(SAMPLE_BACKGROUND_AT, 2, 'touch')).toBe(true);
				input.handleSampleEnd();
				vi.advanceTimersByTime(3000);
				await session.flush();

				expect(await savedListOrder(session)).toEqual(UNCHANGED_ORDER(olderId, newerId));
			} finally {
				session.dispose();
			}
			await expectPickedColorsRestored(olderId);
		});

		it('keeps both modification times and the list order when strokes on the older document are cancelled or change nothing', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			const tab = workspace.activeTab;
			const pixelsBefore = tab.document.composite();
			try {
				workspace.setActiveTool('line');
				tab.drawStart(0, 'mouse');
				tab.draw({ x: 0, y: 5 }, null);
				tab.draw({ x: 9, y: 5 }, { x: 0, y: 5 });
				tab.drawCancel();
				setPixel(tab, SAMPLE_FOREGROUND_AT.x, SAMPLE_FOREGROUND_AT.y, PICKED_FOREGROUND);
				vi.advanceTimersByTime(3000);
				await session.flush();

				expect(tab.document.composite()).toEqual(pixelsBefore);
				expect(await savedListOrder(session)).toEqual(UNCHANGED_ORDER(olderId, newerId));
			} finally {
				session.dispose();
			}
		});

		it('keeps a drawing and an eyedropper pick made in the same save cycle, and refreshes only the drawn document', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			const drawColor: Color = { r: 255, g: 0, b: 0, a: 255 };
			try {
				setPixel(workspace.activeTab, 0, 0, drawColor);
				pickWithEyedropperTool(workspace.activeTab, SAMPLE_FOREGROUND_AT, 0);
				pickWithEyedropperTool(workspace.activeTab, SAMPLE_BACKGROUND_AT, 2);
				await session.flush();

				expect(await savedListOrder(session)).toEqual([
					{ id: olderId, updatedAt: EDIT_TIME.getTime() },
					{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() }
				]);
			} finally {
				session.dispose();
			}

			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				const pixels = restored.tabs[0].document.composite();
				expect(Array.from(pixels.slice(0, 4))).toEqual([255, 0, 0, 255]);
				expect(restored.shared.foregroundColor).toEqual(PICKED_FOREGROUND);
				expect(restored.shared.backgroundColor).toEqual(PICKED_BACKGROUND);
			} finally {
				restoredSession.dispose();
			}
		});

		async function reopenOlderFromSavedWorks(
			workspace: Workspace,
			session: SessionHandle,
			olderId: string
		): Promise<TabState> {
			workspace.closeTab(workspace.tabs.findIndex((tab) => tab.documentId === olderId));
			await session.flush();
			const snapshot = await session.getSavedDocumentSnapshot(olderId);
			if (!snapshot) throw new Error('Expected the older document to be saved');
			return workspace.openSnapshot(snapshot);
		}

		function showTabInEditor(tab: TabState) {
			new TabViewportLayout().show(tab, { width: 800, height: 600 });
		}

		function pixelAt(tab: TabState, x: number, y: number) {
			const offset = (y * tab.document.width + x) * 4;
			return Array.from(tab.document.composite().slice(offset, offset + 4));
		}

		async function expectReopenedOlderRestored(
			olderId: string,
			colors: { foreground: Color; background: Color }
		) {
			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.activeTab.documentId).toBe(olderId);
				const { r: fr, g: fg, b: fb, a: fa } = PICKED_FOREGROUND;
				const { r: br, g: bg, b: bb, a: ba } = PICKED_BACKGROUND;
				expect(pixelAt(restored.activeTab, SAMPLE_FOREGROUND_AT.x, SAMPLE_FOREGROUND_AT.y)).toEqual([fr, fg, fb, fa]);
				expect(pixelAt(restored.activeTab, SAMPLE_BACKGROUND_AT.x, SAMPLE_BACKGROUND_AT.y)).toEqual([br, bg, bb, ba]);
				expect(restored.shared.foregroundColor).toEqual(colors.foreground);
				expect(restored.shared.backgroundColor).toEqual(colors.background);
			} finally {
				restoredSession.dispose();
			}
		}

		it('keeps both modification times and the list order when a saved document is only reopened from My Works', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			try {
				await reopenOlderFromSavedWorks(workspace, session, olderId);
				vi.advanceTimersByTime(3000);
				await session.flush();

				expect(await savedListOrder(session)).toEqual(UNCHANGED_ORDER(olderId, newerId));
			} finally {
				session.dispose();
			}
			await expectReopenedOlderRestored(olderId, {
				foreground: INITIAL_FOREGROUND,
				background: INITIAL_BACKGROUND
			});
		});

		it('keeps both modification times when the editor fits the reopened document to its viewport', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			try {
				showTabInEditor(await reopenOlderFromSavedWorks(workspace, session, olderId));
				vi.advanceTimersByTime(3000);
				await session.flush();

				expect(await savedListOrder(session)).toEqual(UNCHANGED_ORDER(olderId, newerId));
			} finally {
				session.dispose();
			}
			await expectReopenedOlderRestored(olderId, {
				foreground: INITIAL_FOREGROUND,
				background: INITIAL_BACKGROUND
			});
		});

		it('keeps both modification times when colors are only picked from a reopened document', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			try {
				const tab = await reopenOlderFromSavedWorks(workspace, session, olderId);
				showTabInEditor(tab);
				pickWithEyedropperTool(tab, SAMPLE_FOREGROUND_AT, 0);
				pickWithEyedropperTool(tab, SAMPLE_BACKGROUND_AT, 2);
				vi.advanceTimersByTime(3000);
				await session.flush();

				expect(await savedListOrder(session)).toEqual(UNCHANGED_ORDER(olderId, newerId));
			} finally {
				session.dispose();
			}
			await expectReopenedOlderRestored(olderId, {
				foreground: PICKED_FOREGROUND,
				background: PICKED_BACKGROUND
			});
		});

		it('saves an edit made in the same save cycle as reopening, refreshing only the edited document', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			const drawColor: Color = { r: 255, g: 0, b: 0, a: 255 };
			try {
				const tab = await reopenOlderFromSavedWorks(workspace, session, olderId);
				showTabInEditor(tab);
				setPixel(tab, 0, 0, drawColor);
				await session.flush();

				expect(await savedListOrder(session)).toEqual([
					{ id: olderId, updatedAt: EDIT_TIME.getTime() },
					{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() }
				]);
			} finally {
				session.dispose();
			}

			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.activeTab.documentId).toBe(olderId);
				expect(pixelAt(restored.activeTab, 0, 0)).toEqual([255, 0, 0, 255]);
			} finally {
				restoredSession.dispose();
			}
		});

		it('keeps an added layer and frame and settings changed in the same save cycle', async () => {
			const { workspace, session, olderId, newerId } = await openWithTwoSavedDocuments();
			const tab = workspace.activeTab;
			const layerCountBefore = tab.toSnapshot().layers.length;
			const frameCountBefore = tab.toSnapshot().frames.length;
			try {
				tab.addLayer('Added Layer');
				tab.addFrame();
				changeEverySharedSetting(workspace);
				await session.flush();

				expect(await savedListOrder(session)).toEqual([
					{ id: olderId, updatedAt: EDIT_TIME.getTime() },
					{ id: newerId, updatedAt: NEWER_SAVE_TIME.getTime() }
				]);
			} finally {
				session.dispose();
			}

			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				const restoredTab = restored.toSnapshot().tabs[0];
				expect(restoredTab.layers).toHaveLength(layerCountBefore + 1);
				expect(restoredTab.frames).toHaveLength(frameCountBefore + 1);
				expect(restored.shared.foregroundColor).toEqual(PICKED_FOREGROUND);
				expect(restored.shared.activeTool).toBe('line');
			} finally {
				restoredSession.dispose();
			}
		});
	});

	describe('strokes with the debounce timer frozen', () => {
		const RED: Color = { r: 255, g: 0, b: 0, a: 255 };
		const BLUE: Color = { r: 0, g: 0, b: 255, a: 255 };

		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		});

		afterEach(() => {
			vi.useRealTimers();
			vi.restoreAllMocks();
		});

		function pixelAt(tab: TabState, x: number, y: number) {
			const offset = (y * tab.document.width + x) * 4;
			return Array.from(tab.document.composite().slice(offset, offset + 4));
		}

		async function storedPixelAt(documentId: string, x: number, y: number) {
			const storage = await SessionStorage.open();
			try {
				const doc = await storage.getDocument(documentId);
				const layer = doc?.layers[0];
				if (layer?.kind !== 'pixel') return undefined;
				const offset = (y * doc!.width + x) * 4;
				return Array.from(layer.cels[0].pixels.slice(offset, offset + 4));
			} finally {
				storage.close();
			}
		}

		it('restores the first stroke of a new work and its workspace when the session closes right after it', async () => {
			const { workspace, session } = await openSession({});
			const firstId = workspace.activeTab.documentId;
			const secondId = workspace.addTab().documentId;
			setPixel(workspace.activeTab, 3, 4, RED);
			session.dispose();

			await vi.waitFor(async () => expect(await storedPixelAt(secondId, 3, 4)).toEqual([255, 0, 0, 255]));
			const { workspace: restored, session: restoredSession } = await openSession({});
			try {
				expect(restored.tabs.map((tab) => tab.documentId)).toEqual([firstId, secondId]);
				expect(restored.activeTab.documentId).toBe(secondId);
				expect(pixelAt(restored.activeTab, 3, 4)).toEqual([255, 0, 0, 255]);
			} finally {
				restoredSession.dispose();
			}
		});

		it('saves a pending frame edit and a live stroke together, then removes the cancelled preview', async () => {
			const { workspace, session } = await openSession({});
			const untouched = workspace.activeTab;
			const edited = workspace.addTab();
			const drawing = workspace.addTab();
			try {
				await session.flush();
				await session.saveDocumentAs(edited.documentId, 'Animation');
				const untouchedRead = vi.spyOn(untouched.document, 'cel_pixels_at');
				workspace.setActiveTab(1);
				edited.addFrame();
				workspace.setActiveTab(2);
				workspace.setForegroundColor(RED);
				workspace.setActiveTool('line');
				drawing.drawStart(0, 'mouse');
				drawing.draw({ x: 0, y: 1 }, null);
				drawing.draw({ x: 4, y: 1 }, { x: 0, y: 1 });
				await session.flush('exit');
				expect(await storedPixelAt(drawing.documentId, 2, 1)).toEqual([255, 0, 0, 255]);
				expect((await session.getSavedDocumentSnapshot(edited.documentId))?.frames).toHaveLength(2);

				drawing.drawCancel();
				await session.flush();
				expect(await storedPixelAt(drawing.documentId, 2, 1)).toEqual([0, 0, 0, 0]);
				expect(untouchedRead).not.toHaveBeenCalled();
			} finally {
				session.dispose();
			}
		});

		it('retries a failed pixel read with fresh content from all pending tabs', async () => {
			const { workspace, session } = await openSession({});
			const first = workspace.activeTab;
			const second = workspace.addTab();
			try {
				vi.spyOn(second.document, 'cel_pixels_at').mockImplementationOnce(() => {
					throw new Error('pixel read failed');
				});
				await expect(session.flush()).rejects.toThrow('pixel read failed');
				setPixel(second, 1, 0, BLUE);
				await session.flush();

				expect(await storedPixelAt(first.documentId, 0, 0)).toEqual([0, 0, 0, 0]);
				expect(await storedPixelAt(second.documentId, 1, 0)).toEqual([0, 0, 255, 255]);
			} finally {
				session.dispose();
			}
		});

		it('stores every one of several strokes drawn back to back, in fewer saves than strokes', async () => {
			const writeSpy = vi.spyOn(SessionStorage.prototype, 'writeSession');
			const { workspace, session } = await openSession({});
			const documentId = workspace.activeTab.documentId;
			try {
				for (let x = 0; x < 10; x++) setPixel(workspace.activeTab, x, 0, RED);

				await vi.waitFor(async () => expect(await storedPixelAt(documentId, 9, 0)).toEqual([255, 0, 0, 255]));
				for (let x = 0; x < 10; x++) {
					expect(await storedPixelAt(documentId, x, 0)).toEqual([255, 0, 0, 255]);
				}
				expect(writeSpy).toHaveBeenCalledTimes(2);
			} finally {
				session.dispose();
			}
		});

		it('keeps both the new name and the latest stroke when a work is saved while a stroke is being stored', async () => {
			const { workspace, session } = await openSession({});
			const documentId = workspace.activeTab.documentId;
			try {
				setPixel(workspace.activeTab, 0, 0, RED);
				await session.flush();

				setPixel(workspace.activeTab, 1, 0, BLUE);
				await session.saveDocumentAs(documentId, 'Named');
				await session.flush();

				expect(await storedPixelAt(documentId, 1, 0)).toEqual([0, 0, 255, 255]);
				expect((await session.getAllSavedDocuments()).map((doc) => doc.name)).toEqual(['Named']);
			} finally {
				session.dispose();
			}
		});
	});

	it('preserves pixel data across save and restore', async () => {
		const { workspace, session } = await openSession({
			gridColor: '#ECE5D9'
		});

		setPixel(workspace.activeTab, 0, 0, { r: 255, g: 0, b: 0, a: 255 });
		session.markDirty(workspace.activeTab.documentId);
		await session.flush();
		session.dispose();

		const { workspace: restored, session: session2 } = await openSession({
			gridColor: '#ECE5D9'
		});

		const pixels = restored.activeTab.document.composite();
		expect(pixels[0]).toBe(255); // R
		expect(pixels[1]).toBe(0); // G
		expect(pixels[2]).toBe(0); // B
		expect(pixels[3]).toBe(255); // A

		session2.dispose();
	});

	it('preserves multiple tabs with per-tab viewport state', async () => {
		const { workspace, session } = await openSession({
			gridColor: '#ECE5D9'
		});

		// Tab 0: draw red pixel, zoom to 3x
		setPixel(workspace.activeTab, 0, 0, { r: 255, g: 0, b: 0, a: 255 });
		workspace.activeTab.setViewport({
			pixelSize: 32, zoom: 3.0, panX: 100, panY: -50,
			showGrid: false, gridColor: '#ECE5D9', showOnionSkin: false,
			showCenterGuides: false,
			centerGuideAxes: 'both'
		} satisfies ViewportData);
		session.markDirty(workspace.activeTab.documentId);

		// Tab 1: draw blue pixel
		workspace.addTab();
		setPixel(workspace.activeTab, 1, 0, { r: 0, g: 0, b: 255, a: 255 });
		session.markDirty(workspace.activeTab.documentId);

		await session.flush();
		session.dispose();

		const { workspace: restored, session: session2 } = await openSession({
			gridColor: '#ECE5D9'
		});

		expect(restored.tabs).toHaveLength(2);

		// Tab 0: pixel + viewport preserved
		const px0 = restored.tabs[0].document.composite();
		expect(px0[0]).toBe(255); // R
		expect(restored.tabs[0].viewport.zoom).toBe(3.0);
		expect(restored.tabs[0].viewport.panX).toBe(100);
		expect(restored.tabs[0].viewport.showGrid).toBe(false);

		// Tab 1: pixel preserved
		const px1 = restored.tabs[1].document.composite();
		expect(px1[4]).toBe(0); // R
		expect(px1[5]).toBe(0); // G
		expect(px1[6]).toBe(255); // B

		session2.dispose();
	});

	it('removes closed tab from storage on next save', async () => {
		const { workspace, session } = await openSession({
			gridColor: '#ECE5D9'
		});

		workspace.addTab();
		workspace.addTab(); // 3 tabs
		for (const tab of workspace.tabs) {
			session.markDirty(tab.documentId);
		}
		await session.flush();

		// Close middle tab — Workspace.closeTab auto-emits notifyTabRemoved via the notifier.
		const removedDocId = workspace.tabs[1].documentId;
		workspace.closeTab(1);
		await session.flush();
		session.dispose();

		const { workspace: restored, session: session2 } = await openSession({
			gridColor: '#ECE5D9'
		});

		expect(restored.tabs).toHaveLength(2);
		expect(restored.tabs.every((t) => t.documentId !== removedDocId)).toBe(true);

		session2.dispose();
	});

	it('batches rapid markDirty calls into a single save via debounce', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

		const { workspace, session } = await openSession({
			gridColor: '#ECE5D9',
			debounceMs: 3000
		});

		const docId = workspace.activeTab.documentId;
		session.markDirty(docId);
		vi.advanceTimersByTime(1000);
		session.markDirty(docId);
		vi.advanceTimersByTime(1000);
		session.markDirty(docId);

		// Before debounce expires: nothing saved yet
		const { workspace: before, session: sessionBefore } = await openSession({
			gridColor: '#ECE5D9'
		});
		expect(before.tabs[0].documentId).not.toBe(docId);
		sessionBefore.dispose();

		// After debounce + flush
		vi.advanceTimersByTime(3000);
		await session.flush();
		session.dispose();

		vi.useRealTimers();

		const { workspace: after, session: session2 } = await openSession({
			gridColor: '#ECE5D9'
		});
		expect(after.tabs).toHaveLength(1);

		session2.dispose();
	});

	it('flush does not error when nothing is dirty', async () => {
		const { session } = await openSession({
			gridColor: '#ECE5D9'
		});

		await expect(session.flush()).resolves.toBeUndefined();

		session.dispose();
	});

	it('offers the intact draft for export even when a sibling has no readable cels', async () => {
		const { workspace, session } = await openSession({});
		const broken = workspace.activeTab.documentId;
		const healthy = workspace.addTab();
		setPixel(healthy, 0, 0, { r: 255, g: 138, b: 101, a: 255 });
		await session.flush();
		session.dispose();

		const storage = await SessionStorage.open();
		try {
			await corruptHead(broken, { layers: [] });
			await expect(storage.getDocument(broken)).rejects.toThrow('Invalid drawing structure');
			const before = await storage.getWorkspace();
			const failure = await openSession({}).then(({ workspace, session }) => {
				session.dispose();
				throw Error('Unexpected editable session with ' + workspace.tabs.length + ' tabs');
			}, (error: unknown) => error);
			if (failure instanceof Error && !(failure instanceof SessionRecoveryError)) throw failure;
			if (!(failure instanceof SessionRecoveryError)) throw new Error('Expected read-only recovery');
			expect(failure.drawings.map(drawing => drawing.name)).toEqual([healthy.name]);
			expect([...failure.drawings[0].pixels.slice(0, 4)]).toEqual([255, 138, 101, 255]);
			expect(await storage.getWorkspace()).toEqual(before);
			await expect(storage.getDocument(broken)).rejects.toThrow('Invalid drawing structure');
		} finally {
			storage.close();
		}
	});

	it('rejects instead of exposing an editor without persistence when IndexedDB fails', async () => {
		const error = new Error('IndexedDB unavailable');
		vi.spyOn(SessionStorage, 'open').mockRejectedValueOnce(error);
		try {
			await expect(openSession({})).rejects.toBe(error);
		} finally {
			vi.restoreAllMocks();
		}
	});
});
