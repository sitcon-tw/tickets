import prisma from "#config/database";
import type { User } from "#prisma/generated/prisma/client";
import adminEventDashboardRoutes from "#routes/admin/eventDashboard";
import adminReferralsRoutes from "#routes/admin/referrals";
import adminRegistrationsRoutes from "#routes/admin/registrations";
import publicReferralsRoutes from "#routes/public/referrals";
import { calculateRecipients } from "#utils/email";
import { getOrCreateReferral } from "#utils/referral";
import { buildRegistrationExportTable } from "#utils/registration-export";
import type { FastifyInstance } from "fastify";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildTestApp, createTestUser, signInAs } from "./helpers/app";
import { cancel, createOldCode, createTestEvent, register, registerWithCode } from "./helpers/referral";

let publicApp: FastifyInstance;
let adminApp: FastifyInstance;
let admin: User;

before(async () => {
	publicApp = await buildTestApp(publicReferralsRoutes);
	adminApp = await buildTestApp(async fastify => {
		await fastify.register(adminReferralsRoutes);
		await fastify.register(adminRegistrationsRoutes);
		await fastify.register(adminEventDashboardRoutes);
	});
	admin = await createTestUser({ role: "admin" });
});

after(async () => {
	await publicApp.close();
	await adminApp.close();
	await prisma.$disconnect();
});

async function request(app: FastifyInstance, user: User | null, method: "GET" | "POST" | "DELETE", url: string, payload?: object) {
	const response = await app.inject({ method, url, payload, headers: user ? await signInAs(user.id) : {} });
	return { status: response.statusCode, data: response.headers["content-type"]?.includes("json") ? response.json().data : response.body };
}

void test("the success page shows the same code after cancelling and registering again", async () => {
	const [user, event] = [await createTestUser({ name: "Alice" }), await createTestEvent()];
	const first = await register(user, event);
	const before = await request(publicApp, user, "GET", `/registrations/${first.id}/referral-link`);
	assert.equal(before.status, 200);

	await cancel(first);
	const second = await register(user, event);
	const again = await request(publicApp, user, "GET", `/registrations/${second.id}/referral-link`);
	assert.deepEqual(again, before);

	// Everything that looks at the code keeps working for the new registration
	const referral = await prisma.referral.findUniqueOrThrow({ where: { code: before.data.referralCode } });
	await registerWithCode(referral, event);
	const stats = await request(publicApp, user, "GET", `/registrations/referral-stats/${second.id}`);
	assert.deepEqual([stats.status, stats.data.successfulReferrals], [200, 1]);
	const ranking = await request(publicApp, user, "GET", `/referrals/ranking?eventId=${event.id}`);
	assert.deepEqual([ranking.data.currentUserRank, ranking.data.currentUserReferralCount, ranking.data.totalParticipants], [1, 1, 1]);
	const validation = await request(publicApp, null, "POST", "/referrals/validate", { code: referral.code, eventId: event.id });
	assert.deepEqual(validation.data, { isValid: true, isOwnCode: false, referrerName: "Alice" });
});

void test("an older code is valid, whether or not its owner has a ticket", async () => {
	const [user, event] = [await createTestUser({ name: "Dave" }), await createTestEvent()];
	const oldCode = await createOldCode(await register(user, event, { status: "cancelled" }));
	const validate = async () => (await request(publicApp, null, "POST", "/referrals/validate", { code: oldCode.code, eventId: event.id })).data;

	assert.deepEqual(await validate(), { isValid: true, isOwnCode: false, referrerName: "Dave" });
	await register(user, event);
	assert.deepEqual(await validate(), { isValid: true, isOwnCode: false, referrerName: "Dave" });
});

void test("a code that was switched off is not shown", async () => {
	const [user, event] = [await createTestUser(), await createTestEvent()];
	const registration = await register(user, event);
	const { id } = await getOrCreateReferral(user.id, event.id);
	await prisma.referral.update({ where: { id }, data: { isActive: false } });

	assert.equal((await request(publicApp, user, "GET", `/registrations/${registration.id}/referral-link`)).status, 404);
});

void test("deleting a registration keeps the code, its owner and its referrals", async () => {
	const event = await createTestEvent();
	const [current, old] = [await createTestUser(), await createTestUser()];
	const registrations = [await register(current, event), await register(old, event)];
	const codes = [await getOrCreateReferral(current.id, event.id), await createOldCode(registrations[1])];
	for (const code of codes) await registerWithCode(code, event);

	for (const { id } of registrations) assert.equal((await request(adminApp, admin, "DELETE", `/registrations/${id}`)).status, 200);

	for (const [index, user] of [current, old].entries()) {
		const referral = await prisma.referral.findUniqueOrThrow({ where: { id: codes[index].id }, include: { _count: { select: { referredUsers: true } } } });
		assert.deepEqual([referral.userId, referral.registrationId, referral.isActive, referral._count.referredUsers], [user.id, null, true, 1]);
		assert.equal((await getOrCreateReferral(user.id, event.id)).code, referral.code);
	}
});

void test("staff pages, the export and the recipient filter accept codes without a registration", async () => {
	// The staff pages list the best codes of all events, so leave only this one
	await prisma.referral.deleteMany();
	const [owner, event] = [await createTestUser({ name: "No Ticket" }), await createTestEvent()];
	const referral = await getOrCreateReferral(owner.id, event.id);
	assert.equal(referral.registrationId, null);
	await registerWithCode(referral, event);
	await registerWithCode(referral, event);
	const expected = { id: referral.id, code: referral.code, email: owner.email, name: "No Ticket", referralCount: 2 };

	const overview = await request(adminApp, admin, "GET", "/referrals/overview");
	assert.deepEqual(overview.data.topReferrers, [expected]);
	const leaderboard = await request(adminApp, admin, "GET", "/referrals/leaderboard?limit=100");
	assert.partialDeepStrictEqual(leaderboard.data, [expected]);
	const qualified = await request(adminApp, admin, "GET", "/referrals/qualified?minReferrals=2");
	assert.partialDeepStrictEqual(qualified.data, [expected]);
	const draw = await request(adminApp, admin, "POST", "/referrals/draw", { minReferrals: 2, drawCount: 1 });
	assert.partialDeepStrictEqual(draw.data.drawResults, [expected]);
	assert.equal((await request(adminApp, admin, "GET", "/referrals/stats")).status, 200);

	const list = await request(adminApp, admin, "GET", `/registrations?eventId=${event.id}`);
	assert.deepEqual([list.status, list.data.length], [200, 2]);
	assert.equal((await request(adminApp, admin, "GET", `/events/${event.id}/dashboard`)).status, 200);

	const { headers, rows } = await buildRegistrationExportTable({ eventId: event.id });
	assert.deepEqual([...new Set(rows.map(row => row[headers.indexOf("Referred By")]))], [owner.email]);

	assert.deepEqual(await calculateRecipients({ eventIds: [event.id], isReferrer: true }), []);
	assert.equal((await calculateRecipients({ eventIds: [event.id], isReferrer: false })).length, 2);

	assert.deepEqual((await request(publicApp, null, "GET", `/referrals/ranking?eventId=${event.id}`)).data.rankings, []);
});
