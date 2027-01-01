import prisma from "#config/database";
import type { Prisma, Referral, User } from "#prisma/generated/prisma/client";
import { getOrCreateReferral, getReferralStandings, isRanked, normalizeReferralCode, referralOwnerId } from "#utils/referral";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createTestUser } from "./helpers/app";
import { cancel, createOldCode, createTestEvent, register, registerWithCode, type TestEvent } from "./helpers/referral";

after(() => prisma.$disconnect());

const day = (n: number) => new Date(Date.UTC(2026, 11, n));
const codesOf = (user: User, event: TestEvent) => prisma.referral.findMany({ where: { eventId: event.id, OR: [{ userId: user.id }, { registration: { userId: user.id } }] } });
const standingOf = async (user: User, event: TestEvent) => (await getReferralStandings(event.id)).find(standing => standing.userId === user.id);

void test("a person without a registration gets one code per event and keeps it", async () => {
	const [user, event, otherEvent] = [await createTestUser(), await createTestEvent(), await createTestEvent()];

	const referral = await getOrCreateReferral(user.id, event.id);
	assert.match(referral.code, /^[2-9A-HJKMNP-Z]{8}$/);
	assert.equal(referral.userId, user.id);
	assert.equal(referral.registrationId, null);

	assert.deepEqual(await getOrCreateReferral(user.id, event.id), referral);
	assert.notEqual((await getOrCreateReferral(user.id, otherEvent.id)).code, referral.code);
	assert.equal((await codesOf(user, event)).length, 1);
});

void test("the code stays the same when its owner registers, cancels, registers again and is deleted by staff", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const { code } = await getOrCreateReferral(user.id, event.id);
	const current = () => getOrCreateReferral(user.id, event.id);

	const first = await register(user, event);
	assert.deepEqual([(await current()).code, (await current()).registrationId], [code, first.id]);

	await cancel(first);
	assert.equal((await current()).code, code);

	const second = await register(user, event);
	assert.deepEqual([(await current()).code, (await current()).registrationId], [code, second.id]);

	await prisma.registration.delete({ where: { id: second.id } });
	assert.deepEqual([(await current()).code, (await current()).registrationId], [code, null]);
	assert.equal((await codesOf(user, event)).length, 1);
});

/** Runs `deletion` in a transaction that stays open until `action` is waiting for it */
async function deleteDuring<T>(deletion: (tx: Prisma.TransactionClient) => Promise<unknown>, action: () => Promise<T>): Promise<T> {
	let running: Promise<T> | undefined;
	await prisma.$transaction(async tx => {
		await deletion(tx);
		running = action();
		// Asked outside of the transaction, which would see the same activity every time
		let waiting = 0n;
		while (waiting === 0n) {
			await sleep(10);
			[{ waiting }] = await prisma.$queryRaw<[{ waiting: bigint }]>`SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
		}
	});
	assert.ok(running);
	return running;
}

void test("the code is still returned when staff delete the registration or the code at the same moment", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const { id, code } = await getOrCreateReferral(user.id, event.id);
	const registration = await register(user, event);

	const withoutRegistration = await deleteDuring(
		tx => tx.registration.delete({ where: { id: registration.id } }),
		() => getOrCreateReferral(user.id, event.id)
	);
	assert.deepEqual([withoutRegistration.code, withoutRegistration.registrationId], [code, null]);

	await register(user, event);
	const withoutCode = await deleteDuring(
		tx => tx.referral.delete({ where: { id } }),
		() => getOrCreateReferral(user.id, event.id)
	);
	assert.equal(withoutCode.code, code);
});

void test("fifty requests at once produce one code", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const registration = await register(user, event);

	const referrals = await Promise.all(Array.from({ length: 50 }, () => getOrCreateReferral(user.id, event.id)));

	assert.equal(new Set(referrals.map(({ code }) => code)).size, 1);
	const stored = await codesOf(user, event);
	assert.deepEqual(
		stored.map(({ code, registrationId }) => [code, registrationId]),
		[[referrals[0].code, registration.id]]
	);
});

void test("codes from an older backend are adopted, also by fifty requests at once", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const cancelled = await createOldCode(await register(user, event, { status: "cancelled" }), { createdAt: day(5) });
	const confirmed = await createOldCode(await register(user, event), { createdAt: day(4) });

	const referrals = await Promise.all(Array.from({ length: 50 }, () => getOrCreateReferral(user.id, event.id)));

	assert.deepEqual([...new Set(referrals.map(({ code }) => code))], [confirmed.code]);
	assert.equal(referrals[0].userId, user.id);
	assert.deepEqual((await codesOf(user, event)).map(({ code }) => code).sort(), [cancelled.code, confirmed.code].sort());
});

void test("a code an older backend creates later doesn't replace the one already shown", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const first = await register(user, event);
	const { code } = await getOrCreateReferral(user.id, event.id);
	await cancel(first);
	await createOldCode(await register(user, event));

	assert.equal((await getOrCreateReferral(user.id, event.id)).code, code);
});

void test("inactive codes are never adopted, and a code that is switched off is not replaced", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const inactive = await createOldCode(await register(user, event), { isActive: false });

	const referral = await getOrCreateReferral(user.id, event.id);
	assert.notEqual(referral.code, inactive.code);

	await prisma.referral.update({ where: { id: referral.id }, data: { isActive: false } });
	const switchedOff = await getOrCreateReferral(user.id, event.id);
	assert.deepEqual([switchedOff.code, switchedOff.isActive], [referral.code, false]);
});

void test("the migration picks the same code as getOrCreateReferral", async () => {
	const event = await createTestEvent();
	// Which statuses, creation days and ids the codes of one person have; ids of one person must be ordered the same way in SQL and JavaScript
	const people: { status: string; createdAt: Date; isActive?: boolean; id: string }[][] = [
		[
			{ status: "cancelled", createdAt: day(1), id: "a" },
			{ status: "confirmed", createdAt: day(2), id: "b" },
			{ status: "cancelled", createdAt: day(3), id: "c" }
		],
		[
			{ status: "cancelled", createdAt: day(1), id: "a" },
			{ status: "cancelled", createdAt: day(3), id: "b" },
			{ status: "cancelled", createdAt: day(2), id: "c" }
		],
		[
			{ status: "cancelled", createdAt: day(1), id: "Z" },
			{ status: "cancelled", createdAt: day(1), id: "a" },
			{ status: "cancelled", createdAt: day(1), id: "B" }
		],
		[
			{ status: "confirmed", createdAt: day(2), isActive: false, id: "a" },
			{ status: "cancelled", createdAt: day(1), id: "b" }
		]
	];
	const users = await Promise.all(people.map(() => createTestUser()));
	for (const [index, codes] of people.entries()) {
		for (const { status, createdAt, isActive, id } of codes) {
			await createOldCode(await register(users[index], event, { status }), { createdAt, isActive, id: `${id}-${users[index].id}` });
		}
	}

	const migration = readFileSync("prisma/migrations/20270102000000_add_referral_user_binding/migration.sql", "utf8");
	const backfill = migration.match(/^UPDATE "referral" SET[^;]+;/gm) ?? [];
	assert.equal(backfill.length, 2);

	const undo = new Error("undo");
	let picked: (string | undefined)[] = [];
	await prisma
		.$transaction(async tx => {
			await tx.referral.deleteMany({ where: { eventId: { not: event.id } } });
			for (const statement of backfill) await tx.$executeRawUnsafe(statement);
			const rows = await tx.referral.findMany({ where: { eventId: event.id } });
			assert.ok(rows.every(row => row.userId !== null));
			assert.equal(rows.filter(row => row.primaryKey !== null).length, people.length);
			picked = users.map(user => rows.find(row => row.primaryKey === `${event.id}:${user.id}`)?.id);
			throw undo;
		})
		.catch(error => {
			if (error !== undo) throw error;
		});

	const chosen = await Promise.all(users.map(async user => (await getOrCreateReferral(user.id, event.id)).id));
	assert.deepEqual(picked, chosen);
	assert.deepEqual(
		chosen.map(id => id[0]),
		["b", "b", "a", "b"]
	);
});

void test("a generated code that is already taken is replaced by another one", async t => {
	const event = await createTestEvent();
	const taken = await getOrCreateReferral((await createTestUser()).id, event.id);
	await prisma.referral.update({ where: { id: taken.id }, data: { code: "22222222" } });

	// The first two codes come out as 22222222, the third as 33333333
	let calls = 0;
	const randomInt = t.mock.method(crypto, "randomInt", () => (calls++ < 16 ? 0 : 1));
	try {
		const user = await createTestUser();
		assert.equal((await getOrCreateReferral(user.id, event.id)).code, "33333333");
		assert.equal(randomInt.mock.callCount(), 24);

		// 33333333 is taken now as well, so it gives up instead of trying forever
		await assert.rejects(getOrCreateReferral((await createTestUser()).id, event.id), /Could not get a referral code/);
	} finally {
		randomInt.mock.restore();
		await prisma.referral.deleteMany({ where: { code: { in: ["22222222", "33333333"] } } });
	}
});

void test("codes are compared without surrounding spaces and in uppercase", () => {
	assert.equal(normalizeReferralCode("  alice1\n"), "ALICE1");
});

void test("the owner is the user, or the registration's user on codes from an older backend", () => {
	assert.equal(referralOwnerId({ userId: "a", registration: { userId: "b" } }), "a");
	assert.equal(referralOwnerId({ userId: null, registration: { userId: "b" } }), "b");
	assert.equal(referralOwnerId({ userId: null, registration: null }), null);
});

void test("results are counted per person over all of their codes", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const oldCode = await createOldCode(await register(user, event, { status: "cancelled" }), { createdAt: day(1) });
	const registration = await register(user, event);
	const currentCode = await createOldCode(registration, { createdAt: day(2) });

	const friend = await registerWithCode(oldCode, event);
	await registerWithCode(currentCode, event);
	// The same registration on both codes is still one referral
	await prisma.referralUsage.create({ data: { referralId: currentCode.id, registrationId: friend.id, eventId: event.id } });

	const expected = {
		id: currentCode.id,
		code: currentCode.code,
		createdAt: currentCode.createdAt,
		userId: user.id,
		name: user.name,
		email: user.email,
		referralCount: 2,
		hasTicket: true,
		registrationId: registration.id
	};
	assert.deepEqual(await getReferralStandings(event.id), [expected]);

	// Nothing changes once the codes are bound to the user
	await getOrCreateReferral(user.id, event.id);
	assert.deepEqual(await getReferralStandings(event.id), [expected]);
});

void test("only confirmed registrations count, and cancelling one takes it back", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const referral = await getOrCreateReferral(user.id, event.id);
	const friend = await registerWithCode(referral, event);
	const other = await registerWithCode(referral, event);
	assert.equal((await standingOf(user, event))?.referralCount, 2);

	await cancel(friend);
	assert.equal((await standingOf(user, event))?.referralCount, 1);

	// Staff change the status without removing the usage
	await prisma.registration.update({ where: { id: other.id }, data: { status: "cancelled" } });
	assert.equal((await standingOf(user, event))?.referralCount, 0);
	await prisma.registration.update({ where: { id: other.id }, data: { status: "pending" } });
	assert.equal((await standingOf(user, event))?.referralCount, 0);
});

void test("a referrer is ranked only while they have a ticket, and keeps what they collected", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	await registerWithCode(await getOrCreateReferral(user.id, event.id), event);
	const result = async () => {
		const standing = await standingOf(user, event);
		assert.ok(standing);
		return [standing.referralCount, standing.hasTicket, standing.registrationId, isRanked(standing)];
	};

	assert.deepEqual(await result(), [1, false, null, false]);
	const registration = await register(user, event);
	assert.deepEqual(await result(), [1, true, registration.id, true]);
	await cancel(registration);
	assert.deepEqual(await result(), [1, false, null, false]);
	const again = await register(user, event);
	assert.deepEqual(await result(), [1, true, again.id, true]);

	assert.equal(isRanked({ hasTicket: true, referralCount: 0 }), false);
});

void test("using one's own code, inactive codes and other events don't count", async () => {
	const [user, event, otherEvent] = [await createTestUser(), await createTestEvent(), await createTestEvent()];
	const referral = await getOrCreateReferral(user.id, event.id);
	await registerWithCode(referral, event, user);
	await registerWithCode(await getOrCreateReferral(user.id, otherEvent.id), otherEvent);
	assert.equal((await standingOf(user, event))?.referralCount, 0);

	await registerWithCode(referral, event);
	assert.equal((await standingOf(user, event))?.referralCount, 1);
	assert.equal((await standingOf(user, otherEvent))?.hasTicket, false);

	const inactive = await createOldCode(await register(user, event, { status: "cancelled" }), { isActive: false });
	await registerWithCode(inactive, event);
	assert.equal((await standingOf(user, event))?.referralCount, 1);

	await prisma.referral.update({ where: { id: referral.id }, data: { isActive: false } });
	assert.equal(await standingOf(user, event), undefined);
});

void test("the order is fixed: most referrals, then the older code, then the user id", async () => {
	const event = await createTestEvent();
	const [first, second] = [await createTestUser(), await createTestUser()].sort((a, b) => (a.id < b.id ? -1 : 1));
	const [older, best] = [await createTestUser(), await createTestUser()];
	const addCode = async (user: User, createdAt: Date, friends: number): Promise<Referral> => {
		const { id } = await getOrCreateReferral(user.id, event.id);
		const referral = await prisma.referral.update({ where: { id }, data: { createdAt } });
		for (let i = 0; i < friends; i++) await registerWithCode(referral, event);
		return referral;
	};
	await addCode(second, day(2), 1);
	await addCode(first, day(2), 1);
	await addCode(older, day(1), 1);
	await addCode(best, day(3), 2);

	assert.deepEqual(
		(await getReferralStandings(event.id)).map(({ userId }) => userId),
		[best.id, older.id, first.id, second.id]
	);
});

void test("results are complete for more people than a PostgreSQL query takes parameters", async () => {
	const people = 40_000;
	const event = await createTestEvent();
	const key = event.id;
	await prisma.$executeRaw`INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") SELECT ${key} || n, 'Person ' || n, ${key} || n || '@example.com', true, now(), now() FROM generate_series(1, ${people}::int) n`;
	await prisma.$executeRaw`INSERT INTO "referral" ("id", "code", "userId", "primaryKey", "eventId", "updatedAt") SELECT ${key} || n, ${key} || n, ${key} || n, ${key} || ':' || ${key} || n, ${key}, now() FROM generate_series(1, ${people}::int) n`;
	// Everyone has a ticket, and everyone but the first person used the code of the first person
	await prisma.$executeRaw`INSERT INTO "registration" ("id", "userId", "eventId", "ticketId", "email", "updatedAt") SELECT ${key} || n, ${key} || n, ${key}, ${event.ticketId}, ${key} || n || '@example.com', now() FROM generate_series(1, ${people}::int) n`;
	await prisma.$executeRaw`INSERT INTO "referral_usage" ("id", "referralId", "registrationId", "eventId") SELECT ${key} || n, ${key} || '1', ${key} || n, ${key} FROM generate_series(2, ${people}::int) n`;

	try {
		const standings = await getReferralStandings(event.id);
		assert.equal(standings.length, people);
		assert.ok(standings.every(({ hasTicket }) => hasTicket));
		assert.deepEqual([standings[0].userId, standings[0].referralCount, standings[1].referralCount], [`${key}1`, people - 1, 0]);
	} finally {
		// Deleting this many rows one by one takes minutes
		await prisma.$executeRaw`TRUNCATE "event", "user" CASCADE`;
	}
});
