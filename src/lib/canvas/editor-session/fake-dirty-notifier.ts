import type { DirtyNotifier } from './dirty-notifier';

/**
 * Recording fake for `DirtyNotifier`. Tests can assert on `dirtyCalls`,
 * `workspaceDirtyCount`, and `tabRemovedCalls` to verify that editor-session
 * layers emit the right signals without wiring up a real `AutoSave` +
 * `SessionPersistence`.
 */
export interface FakeDirtyNotifier extends DirtyNotifier {
	readonly dirtyCalls: ReadonlyArray<string>;
	readonly workspaceDirtyCount: number;
	readonly tabRemovedCalls: ReadonlyArray<string>;
	reset(): void;
}

export function createFakeDirtyNotifier(): FakeDirtyNotifier {
	const dirtyCalls: string[] = [];
	const tabRemovedCalls: string[] = [];
	let workspaceDirtyCount = 0;

	return {
		markDirty(documentId) {
			dirtyCalls.push(documentId);
		},
		markWorkspaceDirty() {
			workspaceDirtyCount++;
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
		get tabRemovedCalls() {
			return tabRemovedCalls;
		},
		reset() {
			dirtyCalls.length = 0;
			tabRemovedCalls.length = 0;
			workspaceDirtyCount = 0;
		}
	};
}
