import { drawCandidates, generateDrawSeed } from "#utils/referral-draw";
import assert from "node:assert/strict";
import { test } from "node:test";

const people = (count: number) => Array.from({ length: count }, (_, i) => ({ userId: `user-${String(i).padStart(2, "0")}` }));
const draw = (candidates: { userId: string }[], count: number, seed: string) => drawCandidates(candidates, count, seed).map(({ userId }) => userId);

void test("the result is the documented one", () => {
	// Computed with a separate implementation in Python, so a change that would alter past draws fails here
	assert.deepEqual(draw(people(12), 5, "SITCON 2027"), ["user-10", "user-07", "user-00", "user-08", "user-06"]);
	assert.deepEqual(draw(people(12), 5, "2027-01-30 大樂透 03 11 19 28 40 45"), ["user-10", "user-02", "user-05", "user-03", "user-08"]);
	assert.deepEqual(draw(people(12), 5, "1"), ["user-06", "user-10", "user-03", "user-07", "user-05"]);
	assert.deepEqual(draw(people(12), 5, "🎉"), ["user-02", "user-01", "user-10", "user-03", "user-07"]);
});

void test("ids are sorted by character code, so uppercase comes before lowercase", () => {
	// Real user ids mix both. Sorting them by language rules instead would change who is drawn.
	const candidates = ["bQ7", "Bq7", "aZ0", "AZ0", "az0", "0Zz", "9aA", "zA1", "Za1", "ZA1"].map(userId => ({ userId }));

	// Also computed with the separate implementation
	assert.deepEqual(draw(candidates, 10, "SITCON 2027"), ["aZ0", "ZA1", "bQ7", "0Zz", "AZ0", "9aA", "zA1", "Za1", "Bq7", "az0"]);
	assert.deepEqual(draw(candidates, 4, "abc"), ["Bq7", "Za1", "AZ0", "aZ0"]);
});

void test("the order of the candidates doesn't matter and they are left as they were", () => {
	const candidates = people(30);
	const expected = draw(candidates, 30, "seed");

	for (const reordered of [[...candidates].reverse(), [...candidates.slice(11), ...candidates.slice(0, 11)], drawCandidates(candidates, 30, "other")]) {
		const before = [...reordered];
		assert.deepEqual(draw(reordered, 30, "seed"), expected);
		assert.deepEqual(reordered, before);
	}
});

void test("nobody is drawn twice, and drawing more people only adds to the end", () => {
	const all = draw(people(20), 20, "seed");
	assert.deepEqual([...all].sort(), draw(people(20), 100, "other").sort());
	assert.equal(new Set(all).size, 20);
	for (let count = 0; count <= 20; count++) assert.deepEqual(draw(people(20), count, "seed"), all.slice(0, count));
	assert.deepEqual(draw([], 3, "seed"), []);
});

void test("generated seeds differ", () => {
	const seeds = Array.from({ length: 100 }, generateDrawSeed);
	assert.equal(new Set(seeds).size, 100);
	for (const seed of seeds) assert.match(seed, /^[0-9a-f]{32}$/);
});

/** How far the counts are from all being equal. The seeds below are fixed, so the result never varies between runs. */
const chiSquare = (counts: number[]) => {
	const expected = counts.reduce((a, b) => a + b) / counts.length;
	return counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
};
const SEEDS = Array.from({ length: 20_000 }, (_, i) => `seed ${i}`);

void test("everyone is equally likely to be drawn in every place", () => {
	const counts = [0, 1, 2].map(() => new Map(people(10).map(({ userId }) => [userId, 0])));
	for (const seed of SEEDS) draw(people(10), 3, seed).forEach((userId, place) => counts[place].set(userId, counts[place].get(userId)! + 1));

	// 99.9% of fair draws stay below 27.9 (9 degrees of freedom)
	for (const place of counts) assert.ok(chiSquare([...place.values()]) < 27.9, `counts: ${[...place.values()].join(", ")}`);
});

void test("every order of the people drawn is equally likely", () => {
	const orders = new Map<string, number>();
	for (const seed of SEEDS) {
		const order = draw(people(4), 4, seed).join();
		orders.set(order, (orders.get(order) ?? 0) + 1);
	}

	assert.equal(orders.size, 24);
	// 99.9% of fair draws stay below 49.7 (23 degrees of freedom)
	assert.ok(chiSquare([...orders.values()]) < 49.7, `counts: ${[...orders.values()].join(", ")}`);
});
