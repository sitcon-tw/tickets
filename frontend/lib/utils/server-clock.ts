/** How far the server's clock is ahead of this device's (ms, negative = behind); null until the first response. */
let offset: number | null = null;

/**
 * Learns the server's time from the `Date` header of a response. The header was written before the response arrived and
 * is rounded down to the second, so it is never ahead of the server: the highest value seen is the closest one.
 */
export function noteServerDate(header: string | null, receivedAt = Date.now()): void {
	const serverTime = header ? Date.parse(header) : NaN;
	if (Number.isNaN(serverTime)) return;
	offset = Math.max(offset ?? -Infinity, serverTime - receivedAt);
}

/** The server's current time, which decides when tickets go on sale. A device whose clock is wrong still gets this right. */
export function serverNow(): Date {
	return new Date(Date.now() + (offset ?? 0));
}
