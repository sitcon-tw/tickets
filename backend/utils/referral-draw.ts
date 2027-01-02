import crypto from "crypto";

const sha256 = (text: string) => crypto.createHash("sha256").update(text, "utf8");

const RANDOM_BYTES = 6;
const RANDOM_RANGE = 2 ** (RANDOM_BYTES * 8);

/** For a draw nobody chose a seed for */
export const generateDrawSeed = (): string => crypto.randomBytes(16).toString("hex");

/**
 * Returns a function that gives a random integer from 0 up to, but not including, `max`. The n-th number (from 0) is
 * the first 48 bits of SHA-256("<SHA-256 of the seed in hex>:<n>"), so anyone can recompute a draw in any language.
 */
function seededRandomInt(seed: string): (max: number) => number {
	const key = sha256(seed).digest("hex");
	let n = 0;

	return max => {
		// The range is not a multiple of every `max`. Skipping the rest at its end keeps all results equally likely.
		const limit = RANDOM_RANGE - (RANDOM_RANGE % max);
		for (;;) {
			const number = sha256(`${key}:${n++}`).digest().readUIntBE(0, RANDOM_BYTES);
			if (number < limit) return number % max;
		}
	};
}

/**
 * Draw up to `count` of the candidates, in the order they were drawn. Everyone has the same chance.
 *
 * The same seed and candidates always give the same result, whatever order the candidates come in. Drawing more people
 * with the same seed only adds to the end, so nobody who was already drawn drops out.
 */
export function drawCandidates<T extends { userId: string }>(candidates: readonly T[], count: number, seed: string): T[] {
	const pool = [...candidates].sort((a, b) => (a.userId < b.userId ? -1 : 1));
	const drawn = Math.min(count, pool.length);
	const randomInt = seededRandomInt(seed);

	// Fisher–Yates, stopping once enough people are in place
	for (let i = 0; i < drawn; i++) {
		const j = i + randomInt(pool.length - i);
		[pool[i], pool[j]] = [pool[j], pool[i]];
	}
	return pool.slice(0, drawn);
}
