// Escape and Tab belong to the surrounding dialog. G and Shift+G toggle the
// grid and center guides, the very things these settings control.
const PASSED_ON_CODES: ReadonlySet<string> = new Set(['Escape', 'Tab', 'KeyG']);

/**
 * Keydown handler that keeps editing shortcuts from changing the artwork behind
 * open guide settings. Editor shortcuts listen on the window, so attach this
 * anywhere below it. The browser's own response to the key, such as text
 * editing or activating a button, still happens.
 *
 * Handle keydown only: the editor must see keyup to release a modifier that was
 * already held when the settings opened.
 */
export function keepShortcutsFromEditor(event: KeyboardEvent): void {
	if (!PASSED_ON_CODES.has(event.code)) event.stopPropagation();
}
