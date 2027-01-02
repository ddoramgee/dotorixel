/** Fast corruption check for local immutable bytes. No authentication guarantee. */
export function checksum(bytes: Uint8Array) {
	let hash = 2166136261;
	for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 16777619);
	return hash >>> 0;
}
