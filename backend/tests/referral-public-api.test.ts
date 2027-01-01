import prisma from "#config/database";
import type { Prisma, Registration, User } from "#prisma/generated/prisma/client";
import publicEventsRoutes from "#routes/public/events";
import publicReferralsRoutes from "#routes/public/referrals";
import publicRegistrationsRoutes from "#routes/public/registrations";
import { getOrCreateReferral } from "#utils/referral";
import { ApiResponseSchema, EventSchema, PublicReferralRankingDataSchema, ReferralLinkSchema, RegistrationStatsSchema } from "@sitcontix/types";
import type { FastifyInstance } from "fastify";
import assert from "node:assert/strict";
import { after, afterEach, before, mock, test, type Mock } from "node:test";
import { buildTestApp, createTestUser, signInAs } from "./helpers/app";
import { cancel, createOldCode, createTestEvent, register, registerWithCode, type TestEvent } from "./helpers/referral";

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;

let app: FastifyInstance;

before(async () => {
	app = await buildTestApp(async fastify => {
		await fastify.register(publicEventsRoutes);
		await fastify.register(publicReferralsRoutes);
		await fastify.register(publicRegistrationsRoutes);
	});
});

afterEach(() => mock.reset());

after(async () => {
	await app.close();
	await prisma.$disconnect();
});

async function request(user: User | null, method: "GET" | "POST" | "PUT", url: string, payload?: object) {
	const response = await app.inject({ method, url, payload, headers: user ? await signInAs(user.id) : {} });
	const { data, error } = response.json();
	return { status: response.statusCode, data, message: error?.message, body: response.body };
}

const myReferral = async (user: User, event: TestEvent) => (await request(user, "GET", `/events/${event.id}/referral`)).data;
const myStats = async (user: User, event: TestEvent) => (await request(user, "GET", `/events/${event.id}/referral/stats`)).data;
const source = async (user: User, event: TestEvent) => (await request(user, "GET", `/events/${event.id}/referral-source`)).data;
const saveSource = (user: User, event: TestEvent, code: string) => request(user, "PUT", `/events/${event.id}/referral-source`, { code });
const validate = async (user: User | null, event: TestEvent, code: string) => (await request(user, "POST", "/referrals/validate", { code, eventId: event.id })).data;
const signUp = (user: User, event: TestEvent, referralCode?: string) => request(user, "POST", "/registrations", { eventId: event.id, ticketId: event.ticketId, referralCode, formData: {} });
const giveUp = (user: User, registrationId: string) => request(user, "PUT", `/registrations/${registrationId}/cancel`);

/** Forget the shared ranking now instead of after a few seconds. (Mock timers would also catch those of the database pool and mix them up.) */
function expireRanking(timers: Mock<typeof setTimeout>) {
	for (const { arguments: args } of timers.mock.calls) if (args[1] === 5 * SECOND) args[0]();
}

async function ranking(user: User | null, event: TestEvent) {
	const timers = mock.method(globalThis, "setTimeout");
	const { data } = await request(user, "GET", `/referrals/ranking?eventId=${event.id}`);
	expireRanking(timers);
	timers.mock.restore();
	return PublicReferralRankingDataSchema.parse(data);
}

const own = ({ currentUserRank, currentUserReferralCount, currentUserHasTicket }: Awaited<ReturnType<typeof ranking>>) => [currentUserRank, currentUserReferralCount, currentUserHasTicket];

/** An event whose general ticket is not on sale yet, while an invited and a hidden one already are */
async function createUpcomingEvent(saleStart: Date, data: { saleEnd?: Date; preRegistrationStart?: Date } = {}) {
	const event = await createTestEvent();
	const { saleEnd, preRegistrationStart } = data;
	await prisma.event.update({ where: { id: event.id }, data: { preRegistrationStart } });
	await prisma.ticket.update({ where: { id: event.ticketId }, data: { saleStart, saleEnd } });
	const other = { eventId: event.id, name: { "zh-Hant": "其他票", en: "Other" }, price: 0, quantity: 10 } satisfies Prisma.TicketUncheckedCreateInput;
	const invited = await prisma.ticket.create({ data: { ...other, requireInviteCode: true } });
	const hidden = await prisma.ticket.create({ data: { ...other, name: { "zh-Hant": "隱藏的票", en: "Hidden" }, hidden: true, saleStart: new Date(saleStart.getTime() - DAY) } });
	return { ...event, invited: { id: event.id, ticketId: invited.id }, hidden };
}

void test("the event page data tells when tickets go on sale and nothing about hidden tickets", async () => {
	const saleStart = new Date(Date.now() + 30 * DAY);
	const event = await createUpcomingEvent(saleStart);

	const { data, body } = await request(null, "GET", `/events/${event.id}/info`);
	assert.deepEqual([data.preRegistrationStart, data.salePhase, data.saleOpensAt], [null, "upcoming", saleStart.toISOString()]);
	assert.ok(!("tickets" in data));
	for (const secret of [event.hidden.id, "隱藏的票", event.hidden.saleStart!.toISOString(), event.invited.ticketId]) assert.ok(!body.includes(secret));
	// A frontend that doesn't know the new fields yet
	assert.equal(ApiResponseSchema(EventSchema).parse(JSON.parse(body)).success, true);

	const preRegistrationStart = new Date(Date.now() - DAY);
	await prisma.event.update({ where: { id: event.id }, data: { preRegistrationStart } });
	const later = (await request(null, "GET", `/events/${event.id}/info`)).data;
	assert.deepEqual([later.preRegistrationStart, later.salePhase, later.saleOpensAt], [preRegistrationStart.toISOString(), "preRegistration", saleStart.toISOString()]);
});

void test("the code becomes available when pre-registration starts and stays the same until after the sale", async () => {
	const preRegistrationStart = Date.now() + DAY;
	const [saleStart, saleEnd] = [preRegistrationStart + DAY, preRegistrationStart + 2 * DAY];
	const event = await createUpcomingEvent(new Date(saleStart), { saleEnd: new Date(saleEnd), preRegistrationStart: new Date(preRegistrationStart) });
	const user = await createTestUser();

	mock.timers.enable({ apis: ["Date"], now: preRegistrationStart - SECOND });
	const at = async (time: number) => {
		mock.timers.setTime(time);
		const { salePhase } = (await request(null, "GET", `/events/${event.id}/info`)).data;
		return [salePhase, await myReferral(user, event)];
	};

	assert.deepEqual(await at(preRegistrationStart - SECOND), ["upcoming", { available: false, hasTicket: false, referralCode: null, referralLink: null }]);
	assert.equal(await prisma.referral.count({ where: { eventId: event.id } }), 0);

	const [phase, first] = await at(preRegistrationStart + SECOND);
	assert.equal(phase, "preRegistration");
	assert.match(first.referralCode, /^[2-9A-HJKMNP-Z]{8}$/);
	assert.ok(first.referralLink.endsWith(`/zh-Hant/${event.id.slice(-6)}?ref=${first.referralCode}`));
	assert.deepEqual([first.available, first.hasTicket], [true, false]);

	assert.deepEqual(await at(saleStart - SECOND), ["preRegistration", first]);
	assert.deepEqual(await at(saleStart + SECOND), ["open", first]);
	assert.deepEqual(await at(saleEnd + SECOND), ["closed", first]);
});

void test("without a pre-registration time the code is available once the sale starts", async () => {
	const saleStart = Date.now() + DAY;
	const event = await createUpcomingEvent(new Date(saleStart));
	const user = await createTestUser();

	mock.timers.enable({ apis: ["Date"], now: saleStart - SECOND });
	assert.equal((await myReferral(user, event)).available, false);
	mock.timers.setTime(saleStart + SECOND);
	assert.equal((await myReferral(user, event)).available, true);
});

void test("before the sale an invited person sees their code while they have a ticket", async () => {
	const event = await createUpcomingEvent(new Date(Date.now() + DAY));
	const [invited, other] = [await createTestUser(), await createTestUser()];
	const notYet = { available: false, hasTicket: false, referralCode: null, referralLink: null };

	const first = await register(invited, event.invited);
	const referral = await myReferral(invited, event);
	assert.deepEqual([referral.available, referral.hasTicket], [true, true]);
	assert.deepEqual(await myReferral(other, event), notYet);

	assert.equal((await giveUp(invited, first.id)).status, 200);
	assert.deepEqual(await myReferral(invited, event), notYet);

	await register(invited, event.invited);
	assert.deepEqual(await myReferral(invited, event), referral);
});

void test("someone who asks for their code 50 times at once gets one code", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const headers = await signInAs(user.id);
	const responses = await Promise.all(Array.from({ length: 50 }, () => app.inject({ url: `/events/${event.id}/referral`, headers })));

	assert.deepEqual([...new Set(responses.map(response => response.statusCode))], [200]);
	assert.equal(new Set(responses.map(response => response.json().data.referralCode)).size, 1);
	assert.equal(await prisma.referral.count({ where: { eventId: event.id } }), 1);
});

void test("the personal endpoints need an active account and an active event", async () => {
	const [user, disabled, event] = [await createTestUser(), await createTestUser({ isActive: false }), await createTestEvent()];
	const calls = [
		["GET", "referral", undefined],
		["GET", "referral/stats", undefined],
		["GET", "referral-source", undefined],
		["PUT", "referral-source", { code: "ABC234" }]
	] as const;
	const statuses = (who: User | null, ref: string) => Promise.all(calls.map(async ([method, path, payload]) => (await request(who, method, `/events/${ref}/${path}`, payload)).status));

	assert.deepEqual(await statuses(null, event.id), [401, 401, 401, 401]);
	assert.deepEqual(await statuses(disabled, event.id), [423, 423, 423, 423]);
	assert.deepEqual(await statuses(user, "no-such-event"), [404, 404, 404, 404]);

	const slug = `event-${event.id}`;
	await prisma.event.update({ where: { id: event.id }, data: { slug } });
	for (const ref of [event.id, slug, event.id.slice(-6)]) assert.deepEqual(await statuses(user, ref), [200, 200, 200, 422]);

	await prisma.event.update({ where: { id: event.id }, data: { isActive: false } });
	assert.deepEqual(await statuses(user, event.id), [404, 404, 404, 404]);
});

void test("a code that was switched off is reported as such and accepted nowhere", async () => {
	const [owner, friend, event] = [await createTestUser(), await createTestUser(), await createTestEvent()];
	const { referralCode } = await myReferral(owner, event);
	assert.equal((await saveSource(friend, event, referralCode)).status, 200);
	await prisma.referral.update({ where: { code: referralCode }, data: { isActive: false } });

	const referral = await request(owner, "GET", `/events/${event.id}/referral`);
	assert.deepEqual([referral.status, referral.message], [404, "推薦碼已停用"]);
	assert.equal((await validate(friend, event, referralCode)).isValid, false);
	assert.equal((await saveSource(friend, event, referralCode)).status, 422);
	assert.equal((await signUp(friend, event, referralCode)).status, 422);
	// The form would be filled in with a code that can't be submitted
	assert.deepEqual(await source(friend, event), { referralCode: null, referrerName: null });
});

void test("any code of a person is valid without a ticket, except for themselves", async () => {
	const [owner, friend, event, otherEvent] = [await createTestUser({ name: "Dave" }), await createTestUser(), await createTestEvent(), await createTestEvent()];
	const older = await createOldCode(await register(owner, event, { status: "cancelled" }), { createdAt: new Date(Date.now() - DAY) });
	await createOldCode(await register(owner, event, { status: "cancelled" }));
	const { referralCode: shown } = await myReferral(owner, event);
	assert.notEqual(older.code, shown);

	for (const code of [shown, older.code, older.code.toLowerCase(), `  ${shown.toLowerCase()} `]) {
		assert.deepEqual(await validate(null, event, code), { isValid: true, isOwnCode: false, referrerName: "Dave" });
		assert.deepEqual(await validate(friend, event, code), { isValid: true, isOwnCode: false, referrerName: "Dave" });
		assert.deepEqual(await validate(owner, event, code), { isValid: false, isOwnCode: true, referrerName: null });

		const saved = await saveSource(owner, event, code);
		assert.deepEqual([saved.status, saved.message], [422, "不能使用自己的推薦碼"]);
		const registered = await signUp(owner, event, code);
		assert.deepEqual([registered.status, registered.message], [422, "不能使用自己的推薦碼"]);
	}
	assert.deepEqual(await validate(friend, otherEvent, shown), { isValid: false, isOwnCode: false, referrerName: null });
	assert.equal(await prisma.registration.count({ where: { userId: owner.id, status: { not: "cancelled" } } }), 0);
});

void test("the account remembers the last usable code, on every device", async () => {
	const [event, otherEvent, user] = [await createTestEvent(), await createTestEvent(), await createTestUser()];
	const [alice, bob] = [await createTestUser({ name: "Alice" }), await createTestUser({ name: "Bob" })];
	const [aliceCode, bobCode, ownCode, otherCode] = [
		await getOrCreateReferral(alice.id, event.id),
		await getOrCreateReferral(bob.id, event.id),
		await getOrCreateReferral(user.id, event.id),
		await getOrCreateReferral(alice.id, otherEvent.id)
	].map(({ code }) => code);

	assert.deepEqual(await source(user, event), { referralCode: null, referrerName: null });
	const saved = await saveSource(user, event, ` ${aliceCode.toLowerCase()} `);
	assert.deepEqual([saved.status, saved.data], [200, { referralCode: aliceCode, referrerName: "Alice" }]);
	// Every request signs in again, so this is another session
	assert.deepEqual(await source(user, event), { referralCode: aliceCode, referrerName: "Alice" });

	assert.equal((await saveSource(user, event, bobCode)).status, 200);
	const bobSource = { referralCode: bobCode, referrerName: "Bob" };
	assert.deepEqual(await source(user, event), bobSource);

	for (const code of ["NOPE2345", otherCode, ownCode]) assert.equal((await saveSource(user, event, code)).status, 422);
	assert.deepEqual(await source(user, event), bobSource);
	assert.deepEqual(await source(user, otherEvent), { referralCode: null, referrerName: null });

	// Registering without a code doesn't use it, and neither that nor cancelling forgets it
	const first = await signUp(user, event);
	assert.equal(first.status, 201);
	assert.equal(await prisma.referralUsage.count({ where: { eventId: event.id } }), 0);
	assert.equal((await giveUp(user, first.data.id)).status, 200);
	assert.deepEqual(await source(user, event), bobSource);

	// Registering with another one replaces it
	assert.equal((await signUp(user, event, aliceCode)).status, 201);
	assert.deepEqual(await source(user, event), { referralCode: aliceCode, referrerName: "Alice" });
	assert.equal(await prisma.referralSource.count({ where: { userId: user.id } }), 1);
});

void test("saving a code many times at once works", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const codes = await Promise.all(Array.from({ length: 5 }, async () => (await getOrCreateReferral((await createTestUser()).id, event.id)).code));
	const responses = await Promise.all(Array.from({ length: 20 }, (_, index) => saveSource(user, event, codes[index % codes.length])));
	assert.deepEqual([...new Set(responses.map(({ status }) => status))], [200]);
	assert.equal(await prisma.referralSource.count({ where: { userId: user.id } }), 1);
});

void test("registering accepts a code in any case, with or without holding a seat first", async () => {
	const [owner, event] = [await createTestUser(), await createTestEvent()];
	const { referralCode } = await myReferral(owner, event);
	const usages = () => prisma.referralUsage.findMany({ where: { eventId: event.id }, select: { registration: { select: { userId: true, referredBy: true } } }, orderBy: { usedAt: "asc" } });

	const direct = await createTestUser();
	assert.equal((await signUp(direct, event, ` ${referralCode.toLowerCase()}`)).status, 201);
	// The owner has no registration yet, which the previous backend's column can't express
	assert.deepEqual(await usages(), [{ registration: { userId: direct.id, referredBy: null } }]);

	const ownerRegistration = await register(owner, event);
	await myReferral(owner, event);
	const holder = await createTestUser();
	assert.equal((await request(holder, "POST", "/registrations/hold", { eventId: event.id, ticketId: event.ticketId })).status, 201);
	assert.equal((await signUp(holder, event, "NOPE2345")).message, "無效的推薦碼");
	assert.equal((await signUp(holder, event, `${referralCode.toLowerCase()} `)).status, 201);
	assert.deepEqual((await usages())[1], { registration: { userId: holder.id, referredBy: ownerRegistration.id } });
	assert.equal((await source(holder, event)).referralCode, referralCode);

	assert.equal((await signUp(await createTestUser(), event, "  ")).status, 201);
	assert.equal((await usages()).length, 2);
});

void test("a registration succeeds even when its code can't be remembered", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const { code } = await getOrCreateReferral((await createTestUser()).id, event.id);
	let attempts = 0;
	mock.property(prisma.referralSource, "upsert", (() => Promise.reject(new Error(`test ${++attempts}`))) as never);

	assert.equal((await signUp(user, event, code)).status, 201);
	assert.equal(attempts, 1);
	assert.equal(await prisma.referralUsage.count({ where: { eventId: event.id } }), 1);
});

void test("referrals made before the referrer has a ticket count once they have one", async () => {
	const [referrer, friend, event] = [await createTestUser({ name: "王小明" }), await createTestUser(), await createTestEvent()];
	const { referralCode } = await myReferral(referrer, event);

	const friendRegistration = await signUp(friend, event, referralCode);
	assert.equal(friendRegistration.status, 201);
	assert.deepEqual((await ranking(null, event)).rankings, []);
	assert.deepEqual(own(await ranking(referrer, event)), [null, 1, false]);
	assert.deepEqual(own(await ranking(friend, event)), [null, 0, true]);
	assert.deepEqual(own(await ranking(null, event)), [null, null, null]);

	const registration = await signUp(referrer, event);
	assert.deepEqual((await ranking(friend, event)).rankings, [{ rank: 1, censoredName: "王*明", referralCount: 1, isCurrentUser: false }]);
	assert.deepEqual(await ranking(referrer, event), {
		rankings: [{ rank: 1, censoredName: "王小明", referralCount: 1, isCurrentUser: true }],
		currentUserRank: 1,
		currentUserReferralCount: 1,
		currentUserHasTicket: true,
		totalParticipants: 1
	});

	await giveUp(referrer, registration.data.id);
	assert.deepEqual((await ranking(null, event)).rankings, []);
	assert.equal((await validate(null, event, referralCode)).isValid, true);

	await signUp(referrer, event);
	await giveUp(friend, friendRegistration.data.id);
	assert.deepEqual(own(await ranking(referrer, event)), [null, 0, true]);
	await signUp(friend, event, referralCode);
	assert.deepEqual(own(await ranking(referrer, event)), [1, 1, true]);
});

void test("the ranking is counted again after a few seconds, not for every visitor", async () => {
	const [referrer, event] = [await createTestUser(), await createTestEvent()];
	await register(referrer, event);
	const referral = await getOrCreateReferral(referrer.id, event.id);
	const count = async () => (await request(null, "GET", `/referrals/ranking?eventId=${event.id}`)).data.rankings[0]?.referralCount ?? 0;

	const timers = mock.method(globalThis, "setTimeout");
	assert.equal(await count(), 0);
	await registerWithCode(referral, event);
	assert.equal(await count(), 0);
	expireRanking(timers);
	assert.equal(await count(), 1);
});

void test("personal stats cover all codes of a person and match the ranking", async () => {
	const [user, event, otherEvent] = [await createTestUser(), await createTestEvent(), await createTestEvent()];
	const older = await createOldCode(await register(user, event, { status: "cancelled" }), { createdAt: new Date(Date.now() - DAY) });
	const inactive = await createOldCode(await register(user, event, { status: "cancelled" }), { isActive: false });
	const registration = await register(user, event);
	const current = await createOldCode(registration);
	assert.equal((await getOrCreateReferral(user.id, event.id)).id, current.id);

	const friends: Registration[] = [await registerWithCode(older, event), await registerWithCode(current, event)];
	await registerWithCode(inactive, event);
	await registerWithCode(await getOrCreateReferral(user.id, otherEvent.id), otherEvent);
	// Left behind by older versions: someone's own registration, and one that staff cancelled
	await prisma.referralUsage.create({ data: { referralId: older.id, registrationId: registration.id, eventId: event.id } });
	const cancelled = await registerWithCode(current, event);
	await prisma.registration.update({ where: { id: cancelled.id }, data: { status: "cancelled" } });

	const stats = await myStats(user, event);
	assert.deepEqual([stats.hasTicket, stats.totalReferrals, stats.successfulReferrals, stats.referralList.length], [true, 3, 2, 3]);
	assert.deepEqual(own(await ranking(user, event)), [1, 2, true]);
	assert.deepEqual(stats.referralList[0].status, "cancelled");
	assert.match(stats.referralList[0].email, /^..\*+@example\.com$/);

	await cancel(friends[0]);
	assert.equal((await myStats(user, event)).successfulReferrals, 1);
	assert.deepEqual(await myStats(await createTestUser(), event), { hasTicket: false, totalReferrals: 0, successfulReferrals: 0, referralList: [] });
});

void test("the previous frontend can still use the endpoints that take a registration id", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const older = await createOldCode(await register(user, event, { status: "cancelled" }));
	await registerWithCode(older, event);
	const registration = await register(user, event);

	const link = await request(user, "GET", `/registrations/${registration.id}/referral-link`);
	assert.equal(ApiResponseSchema(ReferralLinkSchema).parse(JSON.parse(link.body)).data.referralCode, (await myReferral(user, event)).referralCode);
	const stats = await request(user, "GET", `/registrations/referral-stats/${registration.id}`);
	assert.equal(ApiResponseSchema(RegistrationStatsSchema).parse(JSON.parse(stats.body)).data.successfulReferrals, 1);

	for (const path of [`/registrations/${registration.id}/referral-link`, `/registrations/referral-stats/${registration.id}`]) {
		assert.equal((await request(null, "GET", path)).status, 401);
		assert.equal((await request(await createTestUser(), "GET", path)).status, 404);
	}
});

void test("two people may use each other's codes", async () => {
	const [first, second, event] = [await createTestUser(), await createTestUser(), await createTestEvent()];
	const codes = [(await myReferral(first, event)).referralCode, (await myReferral(second, event)).referralCode];
	assert.equal((await signUp(first, event, codes[1])).status, 201);
	assert.equal((await signUp(second, event, codes[0])).status, 201);
	assert.equal((await ranking(null, event)).totalParticipants, 2);
	for (const user of [first, second]) assert.equal((await myStats(user, event)).successfulReferrals, 1);
});

void test("no response contains a registration id, an email address or someone else's user id", async () => {
	const [referrer, friend, visitor, event] = [await createTestUser({ name: "Referrer" }), await createTestUser(), await createTestUser(), await createTestEvent()];
	const registration = await register(referrer, event);
	const { referralCode } = await myReferral(referrer, event);
	const registered = await signUp(friend, event, referralCode);
	const friendRegistration = await prisma.registration.findFirstOrThrow({ where: { userId: friend.id } });
	assert.equal(friendRegistration.referredBy, registration.id);

	const paths = ["info", "referral", "referral/stats", "referral-source"].map(path => `/events/${event.id}/${path}`);
	const legacy = [`/registrations/${registration.id}/referral-link`, `/registrations/referral-stats/${registration.id}`];
	const bodies = [registered.body.replaceAll(friendRegistration.id, "").replaceAll(friend.id, "").replaceAll(friend.email, "")];
	for (const user of [referrer, friend, visitor]) {
		const responses = [
			...(await Promise.all([...paths, `/referrals/ranking?eventId=${event.id}`, ...(user === referrer ? legacy : [])].map(path => request(user, "GET", path)))),
			await request(user, "POST", "/referrals/validate", { code: referralCode, eventId: event.id }),
			await saveSource(user, event, referralCode)
		];
		bodies.push(...responses.map(({ body }) => body.replaceAll(user.id, "")));
	}

	for (const body of bodies) {
		for (const secret of [registration.id, friendRegistration.id, friendRegistration.checkInToken, ...[referrer, friend, visitor].flatMap(({ id, email }) => [id, email])]) {
			assert.ok(!body.includes(secret), body);
		}
	}
});
