import type { DirtyNotifier } from './dirty-notifier';

export type StrokeSignal = 'in-progress' | 'committed' | 'discarded';

/**
 * Recording fake for `DirtyNotifier`. Tests can assert on `dirtyCalls`,
 * `workspaceDirtyCount`, `strokeCalls`, and `tabRemovedCalls` to verify that
 * editor-session layers emit the right signals without wiring up a real
 * `AutoSave` + `SessionPersistence`.
 */
export interface FakeDirtyNotifier extends DirtyNotifier {
	readonly dirtyCalls: ReadonlyArray<string>;
	readonly workspaceDirtyCount: number;
	readonly strokeCalls: ReadonlyArray<{ readonly signal: StrokeSignal; readonly documentId: string }>;
	readonly tabRemovedCalls: ReadonlyArray<string>;
	reset(): void;
}

export function createFakeDirtyNotifier(): FakeDirtyNotifier {
	const dirtyCalls: string[] = [];
	const strokeCalls: { signal: StrokeSignal; documentId: string }[] = [];
	const tabRemovedCalls: string[] = [];
	let workspaceDirtyCount = 0;

	return {
		markDirty(documentId) {
			dirtyCalls.push(documentId);
		},
		markWorkspaceDirty() {
			workspaceDirtyCount++;
		},
		markStrokeInProgress(documentId) {
			strokeCalls.push({ signal: 'in-progress', documentId });
		},
		commitStroke(documentId) {
			strokeCalls.push({ signal: 'committed', documentId });
		},
		discardStroke(documentId) {
			strokeCalls.push({ signal: 'discarded', documentId });
		},
		notifyTabRemoved(documentId) {
			tabRemovedCalls.push(documentId);
		},
		get dirtyCalls() {
			return dirtyCalls;
		},
		get workspaceDirtyCount() {
			return workspaceDirtyCount;
		},
		get strokeCalls() {
			return strokeCalls;
		},
		get tabRemovedCalls() {
			return tabRemovedCalls;
		},
		reset() {
			dirtyCalls.length = 0;
			strokeCalls.length = 0;
			tabRemovedCalls.length = 0;
			workspaceDirtyCount = 0;
		}
	};
}
