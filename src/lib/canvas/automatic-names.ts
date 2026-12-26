import * as m from '$lib/paraglide/messages';
import { locales } from '$lib/paraglide/runtime';

export type AutomaticLayerName =
	| { readonly kind: 'pixel'; readonly number: number }
	| { readonly kind: 'reference' };

export interface AutomaticNames {
	readonly untitledNumber?: number;
	readonly automaticLayerNames?: Readonly<Record<string, AutomaticLayerName>>;
}

export function documentName({ name, untitledNumber }: { name: string; untitledNumber?: number }) {
	return untitledNumber === undefined ? name : m.document_default_name({ n: untitledNumber });
}

export function layerName(name: string, automatic?: AutomaticLayerName) {
	if (!automatic) return name;
	return automatic.kind === 'reference'
		? m.reference_layer_default_name()
		: m.layer_default_name({ n: automatic.number });
}

// Avoid collisions in any display language without classifying existing strings.
export function availableNumber(kind: 'document' | 'pixel', start: number, names: string[]) {
	const used = new Set(names);
	const format = kind === 'document' ? m.document_default_name : m.layer_default_name;
	let n = start;
	while (locales.some((locale) => used.has(format({ n }, { locale })))) n++;
	return n;
}
