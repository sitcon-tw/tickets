import prisma from "#config/database";
import type { User } from "#prisma/generated/prisma/client";
import adminEventDashboardRoutes from "#routes/admin/eventDashboard";
import adminReferralsRoutes from "#routes/admin/referrals";
import adminRegistrationsRoutes from "#routes/admin/registrations";
import { calculateRecipients } from "#utils/email";
import { getOrCreateReferral } from "#utils/referral";
import type { Permission, ReferralTreeNode, TargetAudience } from "@sitcontix/types";
import type { FastifyError, FastifyInstance } from "fastify";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildTestApp, createTestUser, signInAs } from "./helpers/app";
import { cancel, createOldCode, createTestEvent, register, registerWithCode, type TestEvent } from "./helpers/referral";

let app: FastifyInstance;
let admin: User;

before(async () => {
	app = await buildTestApp(async fastify => {
		// The response schemas only accept errors in the format that app.ts gives them
		fastify.setErrorHandler<FastifyError>((error, _request, reply) => reply.code(error.statusCode ?? 500).send({ success: false, error: { code: error.code, message: error.message } }));
		await fastify.register(adminReferralsRoutes);
		await fastify.register(adminRegistrationsRoutes);
		await fastify.register(adminEventDashboardRoutes);
	});
	admin = await createTestUser({ role: "admin" });
});

after(async () => {
	await app.close();
	await prisma.$disconnect();
});

async function request(user: User, method: "GET" | "POST" | "DELETE", url: string, payload?: object) {
	const response = await app.inject({ method, url, payload, headers: await signInAs(user.id) });
	return { status: response.statusCode, data: response.headers["content-type"]?.includes("json") ? response.json().data : response.body };
}
const get = async (url: string) => (await request(admin, "GET", url)).data;
const draw = (body: object, user = admin) => request(user, "POST", "/referrals/draw", body);

const userIds = (referrers: { userId: string }[]) => referrers.map(({ userId }) => userId);
const codeOf = (user: User, event: TestEvent) => getOrCreateReferral(user.id, event.id);

/** Someone with a ticket who referred `count` people */
async function createReferrer(event: TestEvent, count: number, name = "Referrer"): Promise<User> {
	const user = await createTestUser({ name });
	await register(user, event);
	const code = await codeOf(user, event);
	for (let i = 0; i < count; i++) await registerWithCode(code, event);
	return user;
}

/** A user with a custom role that has these permissions on these events */
async function createStaff(permissions: Permission[], events: TestEvent[], allEvents = false): Promise<User> {
	const role = await prisma.role.create({ data: { name: crypto.randomUUID(), permissions: JSON.stringify(permissions), allEvents } });
	return createTestUser({ role: "custom", roleId: role.id, permissions: JSON.stringify(events.map(({ id }) => id)) });
}

void test("the list and the export name the owner of the code, with or without a registration of their own", async () => {
	const event = await createTestEvent();
	const [withTicket, withoutTicket, cancelled, deleted] = await Promise.all([1, 2, 3, 4].map(() => createTestUser()));
	const ticket = await register(withTicket, event);
	// Their first code still belongs to the registration they cancelled
	const oldCode = await createOldCode(await register(withTicket, event, { status: "cancelled" }));
	const cancelledRegistration = await register(cancelled, event);
	const cancelledCode = await codeOf(cancelled, event);
	const deletedRegistration = await register(deleted, event);
	const deletedCode = await codeOf(deleted, event);

	const expected = new Map([
		[(await registerWithCode(oldCode, event)).id, { referredBy: ticket.id, referrer: { id: ticket.id, email: withTicket.email } }],
		[(await registerWithCode(await codeOf(withoutTicket, event), event)).id, { referredBy: null, referrer: { id: withoutTicket.id, email: withoutTicket.email } }],
		[(await registerWithCode(cancelledCode, event)).id, { referredBy: null, referrer: { id: cancelled.id, email: cancelled.email } }],
		[(await registerWithCode(deletedCode, event)).id, { referredBy: null, referrer: { id: deleted.id, email: deleted.email } }],
		[(await register(await createTestUser(), event)).id, { referredBy: null, referrer: null }]
	]);
	await cancel(cancelledRegistration);
	assert.equal((await request(admin, "DELETE", `/registrations/${deletedRegistration.id}`)).status, 200);

	const list: { id: string; referredBy: string | null; referrer: { id: string; email: string } | null }[] = await get(`/registrations?eventId=${event.id}&limit=100`);
	const csv: string = await get(`/registrations/export?eventId=${event.id}`);
	for (const [id, { referredBy, referrer }] of expected) {
		const registration = list.find(item => item.id === id);
		assert.deepEqual([registration?.referredBy, registration?.referrer], [referredBy, referrer]);
		const row = csv.split("\n").find(line => line.startsWith(`"${id}"`));
		assert.equal(row?.split('","')[6], referrer?.email ?? "");
	}
});

void test("Registration.referredBy is not read, and using one's own code is not a referral", async () => {
	const event = await createTestEvent();
	const [someone, self] = [await createTestUser(), await createTestUser()];
	const someonesTicket = await register(someone, event);
	const withoutUsage = await register(await createTestUser(), event);
	await prisma.registration.update({ where: { id: withoutUsage.id }, data: { referredBy: someonesTicket.id } });
	const ownCode = await registerWithCode(await codeOf(self, event), event, self);

	const list: { id: string; referrer: object | null }[] = await get(`/registrations?eventId=${event.id}`);
	for (const { id } of [withoutUsage, ownCode]) assert.equal(list.find(item => item.id === id)?.referrer, null);
	assert.deepEqual((await calculateRecipients({ eventIds: [event.id], hasReferrals: true })).length, 0);
	assert.deepEqual((await get(`/referrals/overview?eventId=${event.id}`)).totalReferrals, 0);
});

void test("the ranking and the qualified list have one entry per person with a ticket, for one event", async () => {
	const [event, otherEvent] = [await createTestEvent(), await createTestEvent()];
	const winner = await createTestUser({ name: "Winner" });
	const cancelledRegistration = await register(winner, event);
	const oldCode = await createOldCode(cancelledRegistration);
	await registerWithCode(oldCode, event);
	await cancel(cancelledRegistration);
	await register(winner, event);
	const newCode = await codeOf(winner, event);
	await registerWithCode(newCode, event);
	await registerWithCode(newCode, event);
	await cancel(await registerWithCode(newCode, event));
	const second = await createReferrer(event, 2);
	const third = await createReferrer(event, 1);

	// Left out: no ticket, a cancelled one, and nobody referred
	const noTicket = await codeOf(await createTestUser(), event);
	for (let i = 0; i < 5; i++) await registerWithCode(noTicket, event);
	const quitter = await createTestUser();
	const quitterRegistration = await register(quitter, event);
	await registerWithCode(await codeOf(quitter, event), event);
	await cancel(quitterRegistration);
	await createReferrer(event, 0);
	// In another event, more than anyone here
	await createReferrer(otherEvent, 4);

	const leaderboard = await get(`/referrals/leaderboard?eventId=${event.id}`);
	assert.deepEqual(
		leaderboard.map(({ rank, userId, referralCount }: { rank: number; userId: string; referralCount: number }) => [rank, userId, referralCount]),
		[
			[1, winner.id, 3],
			[2, second.id, 2],
			[3, third.id, 1]
		]
	);
	assert.partialDeepStrictEqual(leaderboard[0], { name: "Winner", email: winner.email, code: newCode.code, id: newCode.id });

	const secondPage = await get(`/referrals/leaderboard?eventId=${event.id}&limit=2&page=2`);
	assert.deepEqual([secondPage.length, secondPage[0].rank, secondPage[0].userId], [1, 3, third.id]);

	assert.deepEqual(userIds(await get(`/referrals/qualified?eventId=${event.id}`)), [winner.id, second.id, third.id]);
	assert.deepEqual(userIds(await get(`/referrals/qualified?eventId=${event.id}&minReferrals=2`)), [winner.id, second.id]);
	assert.deepEqual(await get(`/referrals/qualified?eventId=${event.id}&minReferrals=4`), []);
});

void test("the ranking, the qualified list and the draw need an event that exists", async () => {
	assert.equal((await request(admin, "GET", "/referrals/leaderboard")).status, 400);
	assert.equal((await request(admin, "GET", "/referrals/qualified")).status, 400);
	assert.equal((await draw({ minReferrals: 1, drawCount: 1 })).status, 400);

	for (const path of ["leaderboard", "qualified", "overview", "stats"]) assert.equal((await request(admin, "GET", `/referrals/${path}?eventId=missing`)).status, 404);
	assert.equal((await draw({ eventId: "missing" })).status, 404);
});

void test("the overview, the statistics and the dashboard count people who were referred, per referrer", async () => {
	const [event, otherEvent] = [await createTestEvent(), await createTestEvent()];
	const withTicket = await createReferrer(event, 2, "Alice");
	const noTicket = await createTestUser({ name: "Erin" });
	await registerWithCode(await codeOf(noTicket, event), event);
	// Both only have a code, and a cancelled referral doesn't count
	await codeOf(await createTestUser(), event);
	await cancel(await registerWithCode(await codeOf(await createTestUser(), event), event));
	await createReferrer(otherEvent, 7);

	// Alice, the three people who were referred, and the one who cancelled
	const conversionRate = 60;

	const overview = await get(`/referrals/overview?eventId=${event.id}`);
	assert.deepEqual([overview.totalReferrals, overview.uniqueReferrers, overview.conversionRate], [3, 2, conversionRate]);
	// The top list follows the ranking, so only people with a ticket are in it
	assert.deepEqual(userIds(overview.topReferrers), [withTicket.id]);

	assert.deepEqual((await get(`/events/${event.id}/dashboard`)).referralStats, { totalReferrals: 3, activeReferrers: 2, conversionRate });

	const stats = await get(`/referrals/stats?eventId=${event.id}`);
	const today = new Date().toISOString().split("T")[0];
	assert.deepEqual(stats.dailyStats, [{ date: today, count: 3 }]);
	assert.deepEqual(
		stats.conversionFunnel.map(({ count }: { count: number | string }) => count),
		[5, 3, `${conversionRate}%`]
	);
	assert.deepEqual(stats.topSources, [
		{ source: `Alice (${(await codeOf(withTicket, event)).code})`, count: 2 },
		{ source: `Erin (${(await codeOf(noTicket, event)).code})`, count: 1 }
	]);
	assert.deepEqual((await get(`/referrals/stats?eventId=${event.id}&endDate=2020-01-01`)).topSources, []);
});

void test("statistics add up several codes of the same person", async () => {
	const event = await createTestEvent();
	const user = await createTestUser({ name: "Dave" });
	const first = await register(user, event);
	const oldCode = await createOldCode(first);
	await registerWithCode(oldCode, event);
	await cancel(first);
	const second = await createOldCode(await register(user, event));
	await registerWithCode(second, event);

	assert.deepEqual((await get(`/referrals/stats?eventId=${event.id}`)).topSources, [{ source: `Dave (${second.code})`, count: 2 }]);
	const overview = await get(`/referrals/overview?eventId=${event.id}`);
	assert.deepEqual([overview.uniqueReferrers, overview.topReferrers.length, overview.topReferrers[0].referralCount], [1, 1, 2]);
});

void test("someone who may only manage some events sees only those", async () => {
	const [own, alsoOwn, other] = [await createTestEvent(), await createTestEvent(), await createTestEvent()];
	const ownReferrer = await createReferrer(own, 1);
	const alsoOwnReferrer = await createReferrer(alsoOwn, 2);
	const otherReferrer = await createReferrer(other, 3);
	const staff = await createStaff(["referrals:view", "referrals:draw"], [own, alsoOwn]);
	const view = (path: string, user = staff) => request(user, "GET", `/referrals/${path}`);
	const registrationOf = async (user: User) => (await prisma.registration.findFirstOrThrow({ where: { userId: user.id } })).id;

	for (const path of ["leaderboard", "qualified", "overview", "stats"]) {
		assert.equal((await view(`${path}?eventId=${own.id}`)).status, 200);
		assert.equal((await view(`${path}?eventId=${other.id}`)).status, 404);
	}
	assert.equal((await view(`tree/${await registrationOf(ownReferrer)}`)).status, 200);
	assert.equal((await view(`tree/${await registrationOf(otherReferrer)}`)).status, 404);
	assert.equal((await draw({ eventId: own.id }, staff)).status, 200);
	assert.equal((await draw({ eventId: other.id }, staff)).status, 404);
	// The event that is drawn from is the one that is checked
	assert.equal((await request(staff, "POST", `/referrals/draw?eventId=${own.id}`, { eventId: other.id })).status, 404);

	// Without an event, the totals cover the events they may manage
	const overview = (await view("overview")).data;
	assert.deepEqual([overview.totalReferrals, overview.uniqueReferrers, overview.conversionRate], [3, 2, 60]);
	assert.deepEqual(userIds(overview.topReferrers), [alsoOwnReferrer.id, ownReferrer.id]);
	const stats = (await view("stats")).data;
	assert.deepEqual([stats.conversionFunnel[0].count, stats.conversionFunnel[1].count, stats.topSources.length], [5, 3, 2]);

	const noEvents = await createStaff(["referrals:view"], []);
	assert.deepEqual((await view("overview", noEvents)).data, { totalReferrals: 0, uniqueReferrers: 0, conversionRate: 0, topReferrers: [] });
	assert.equal((await view(`leaderboard?eventId=${own.id}`, noEvents)).status, 404);

	const everywhere = await createStaff(["referrals:view"], [], true);
	assert.equal((await view(`leaderboard?eventId=${other.id}`, everywhere)).status, 200);
	assert.ok((await view("overview", everywhere)).data.totalReferrals >= 6);
});

void test("seeing referrals and drawing are separate permissions, and event admins have neither", async () => {
	const event = await createTestEvent();
	await createReferrer(event, 1);
	const viewer = await createStaff(["referrals:view"], [event]);
	const eventAdmin = await createTestUser({ role: "eventAdmin", permissions: JSON.stringify([event.id]) });

	assert.equal((await request(viewer, "GET", `/referrals/leaderboard?eventId=${event.id}`)).status, 200);
	assert.equal((await draw({ eventId: event.id }, viewer)).status, 403);
	assert.equal((await request(eventAdmin, "GET", `/referrals/leaderboard?eventId=${event.id}`)).status, 403);
	assert.equal((await draw({ eventId: event.id }, eventAdmin)).status, 403);
});

/** A tree as nested names, e.g. ["A", ["B"], ["C"]] */
type Names = [string, ...Names[]];
const names = ({ name, children }: ReferralTreeNode): Names => [name, ...children.map(names)];

void test("the tree follows the owners of the codes, whichever code was used", async () => {
	const event = await createTestEvent();
	const [root, a, b, c] = await Promise.all(["Root", "A", "B", "C"].map(name => createTestUser({ name })));
	const first = await register(root, event);
	const oldCode = await createOldCode(first);
	await cancel(first);
	const current = await register(root, event);
	await registerWithCode(oldCode, event, a);
	await registerWithCode(await codeOf(root, event), event, b);
	const last = await registerWithCode(await codeOf(b, event), event, c);
	await cancel(await registerWithCode(await codeOf(root, event), event));

	const tree: ReferralTreeNode = await get(`/referrals/tree/${current.id}`);
	assert.deepEqual(names(tree), ["Root", ["A"], ["B", ["C"]]]);
	assert.partialDeepStrictEqual(tree, { id: current.id, email: root.email, referralCode: (await codeOf(root, event)).code });
	assert.partialDeepStrictEqual(tree.children[1].children[0], { id: last.id, email: c.email });
	assert.equal((await request(admin, "GET", "/referrals/tree/missing")).status, 404);
});

void test("people who used each other's codes are listed again but not expanded again", async () => {
	for (const size of [2, 3]) {
		const event = await createTestEvent();
		const circle = await Promise.all(["A", "B", "C"].slice(0, size).map(name => createTestUser({ name })));
		// Codes exist before anyone has a ticket, so everyone can use the code of the person before them
		const codes = [];
		for (const user of circle) codes.push(await codeOf(user, event));
		const registrations = [];
		for (const [i, user] of circle.entries()) registrations.push(await registerWithCode(codes[(i + size - 1) % size], event, user));
		await registerWithCode(codes[0], event, await createTestUser({ name: "X" }));

		const tree = await get(`/referrals/tree/${registrations[0].id}`);
		assert.deepEqual(names(tree), size === 2 ? ["A", ["B", ["A"]], ["X"]] : ["A", ["B", ["C", ["A"]]], ["X"]]);
	}
});

void test("a very long chain of referrals is cut off instead of failing", async () => {
	const event = await createTestEvent();
	const ids = Array.from({ length: 1000 }, (_, i) => `${event.id}-${i}`);
	const now = new Date();
	await prisma.user.createMany({ data: ids.map(id => ({ id, name: "Link", email: `${id}@example.com`, emailVerified: true, createdAt: now, updatedAt: now })) });
	await prisma.registration.createMany({ data: ids.map(id => ({ id, userId: id, eventId: event.id, ticketId: event.ticketId, email: `${id}@example.com` })) });
	await prisma.referral.createMany({ data: ids.map(id => ({ id, code: id, userId: id, primaryKey: `${event.id}:${id}`, eventId: event.id })) });
	await prisma.referralUsage.createMany({ data: ids.slice(1).map((id, i) => ({ referralId: ids[i], registrationId: id, eventId: event.id })) });

	const { status, data } = await request(admin, "GET", `/referrals/tree/${ids[0]}`);
	assert.equal(status, 200);
	let depth = 0;
	for (let node: ReferralTreeNode = data; node.children.length > 0; [node] = node.children) depth++;
	assert.equal(depth, 100);
});

void test("any text works as a seed, and repeating a draw gives the same result", async () => {
	const event = await createTestEvent();
	const referrers = [];
	for (let i = 0; i < 6; i++) referrers.push(await createReferrer(event, 1 + (i % 2)));

	const results = [];
	for (const seed of ["SITCON 2027", "abc", "12345", " ", "大樂透 03 11 19", "🎉", "-", "x".repeat(200)]) {
		const { status, data } = await draw({ eventId: event.id, drawCount: 3, seed });
		assert.equal(status, 200);
		assert.deepEqual([data.seed, data.drawCount, data.eligibleCount, data.drawResults.length], [seed, 3, 6, 3]);
		assert.deepEqual(
			data.drawResults.map(({ rank }: { rank: number }) => rank),
			[1, 2, 3]
		);
		assert.deepEqual((await draw({ eventId: event.id, drawCount: 3, seed })).data, data);
		results.push(userIds(data.drawResults).join());
	}
	assert.ok(new Set(results).size > 1);

	for (const seed of ["", "x".repeat(201), 5]) assert.equal((await draw({ eventId: event.id, seed })).status, 400);
});

void test("a draw without a seed returns the one it made up", async () => {
	const event = await createTestEvent();
	for (let i = 0; i < 5; i++) await createReferrer(event, 1);

	const [first, second] = [(await draw({ eventId: event.id, drawCount: 5 })).data, (await draw({ eventId: event.id, drawCount: 5 })).data];
	assert.notEqual(first.seed, second.seed);
	assert.match(first.seed, /^[0-9a-f]{32}$/);
	assert.deepEqual((await draw({ eventId: event.id, drawCount: 5, seed: first.seed })).data, first);
});

void test("a draw picks from the qualified list: everyone once, and no one else", async () => {
	const [event, otherEvent] = [await createTestEvent(), await createTestEvent()];
	const user = await createTestUser();
	const first = await register(user, event);
	const codes = [await createOldCode(first)];
	await cancel(first);
	codes.push(await createOldCode(await register(user, event)));
	for (const code of codes) await registerWithCode(code, event);
	await createReferrer(event, 2);
	await createReferrer(event, 1);
	await registerWithCode(await codeOf(await createTestUser(), event), event);
	await createReferrer(otherEvent, 5);

	const qualified = userIds(await get(`/referrals/qualified?eventId=${event.id}`));
	assert.equal(qualified.length, 3);
	const all = (await draw({ eventId: event.id, drawCount: 50, seed: "all" })).data;
	assert.deepEqual([all.drawCount, all.eligibleCount, userIds(all.drawResults).sort()], [3, 3, qualified.sort()]);

	const two = (await draw({ eventId: event.id, drawCount: 50, minReferrals: 2, seed: "all" })).data;
	assert.deepEqual([two.drawCount, userIds(two.drawResults).sort()], [2, userIds(await get(`/referrals/qualified?eventId=${event.id}&minReferrals=2`)).sort()]);
	assert.equal((await draw({ eventId: event.id, minReferrals: 3 })).status, 422);

	// The order in which the database returns people depends on how many they referred, the result doesn't
	const before = userIds(await get(`/referrals/qualified?eventId=${event.id}`));
	for (let i = 0; i < 3; i++) await registerWithCode(await codeOf({ ...user, id: before[2] }, event), event);
	assert.notDeepEqual(userIds(await get(`/referrals/qualified?eventId=${event.id}`)), before);
	assert.deepEqual(userIds((await draw({ eventId: event.id, drawCount: 50, seed: "all" })).data.drawResults), userIds(all.drawResults));
});

void test("the recipient filters find who was referred and who referred someone", async () => {
	const [event, otherEvent] = [await createTestEvent(), await createTestEvent()];
	const referrer = await createReferrer(event, 1);
	const onlyACode = await createReferrer(event, 0);
	// Referred someone to the other event only
	await createReferrer(otherEvent, 1);
	await register(await prisma.user.findFirstOrThrow({ where: { registrations: { some: { eventId: otherEvent.id, referralUsage: { none: {} } } } } }), event);
	const erin = await createTestUser();
	const referredByErin = await registerWithCode(await codeOf(erin, event), event);

	const recipients = async (filter: TargetAudience) => (await calculateRecipients({ eventIds: [event.id], ...filter })).map(({ email }) => email);
	const everyone = await recipients({});
	assert.equal(everyone.length, 5);

	const referred = await recipients({ hasReferrals: true });
	assert.equal(referred.length, 2);
	assert.ok(referred.includes(referredByErin.email));
	assert.deepEqual([...referred, ...(await recipients({ hasReferrals: false }))].sort(), [...everyone].sort());

	assert.deepEqual(await recipients({ isReferrer: true }), [referrer.email]);
	const others = await recipients({ isReferrer: false });
	assert.ok(others.includes(onlyACode.email));
	assert.deepEqual([referrer.email, ...others].sort(), [...everyone].sort());
});
