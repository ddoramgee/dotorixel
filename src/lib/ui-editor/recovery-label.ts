import * as m from '$lib/paraglide/messages';

export function recoveryLabel(reason: string) {
	switch (reason) {
		case 'Different version':
			return m.recovery_different();
		case 'The original was deleted':
			return m.recovery_deleted();
		case 'Reference Layer missing':
			return m.recovery_missing();
		default:
			return m.recovery_unlisted();
	}
}
