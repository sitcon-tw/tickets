import prisma from "#config/database";
import adminInvitationCodesRoutes from "#routes/admin/invitationCodes";
import type { FastifyInstance } from "fastify";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { buildTestApp, createTestUser, signInAs } from "./helpers/app";

const CODES = {
	unused: { usedCount: 0 },
	"partly used": { usedCount: 1 },
	"used up": { usedCount: 2 },
	disabled: { usedCount: 0, isActive: false },
	// Left behind by an earlier bug
	negative: { usedCount: -1 },
	"negative and disabled": { usedCount: -1, isActive: false }
};

let app: FastifyInstance;

before(async () => {
	app = await buildTestApp(async fastify => {
		await fastify.register(adminInvitationCodesRoutes, { prefix: "/admin" });
	});
});

after(async () => {
	await app?.close();
	await prisma.$disconnect();
});

/** An event whose only ticket has one invitation code in every state of `CODES` */
async function createEvent() {
	const event = await prisma.event.create({
		data: {
			name: { "zh-Hant": "測試活動", en: "Test event" },
			startDate: new Date("2099-03-01T01:00:00Z"),
			endDate: new Date("2099-03-01T09:00:00Z"),
			tickets: {
				create: {
					name: { "zh-Hant": "邀請票", en: "Invited" },
					price: 0,
					quantity: 100,
					requireInviteCode: true,
					invitationCodes: { create: Object.entries(CODES).map(([name, data]) => ({ name, code: randomUUID(), usageLimit: 2, ...data })) }
				}
			}
		},
		include: { tickets: true }
	});
	return { id: event.id, ticketId: event.tickets[0].id };
}

async function listNames(headers: { cookie: string }, query: Record<string, string>): Promise<string[]> {
	const response = await app.inject({ url: "/admin/invitation-codes", query, headers });
	assert.equal(response.statusCode, 200, response.body);
	return (response.json().data as { name: string }[]).map(code => code.name).sort();
}

void test("an event admin only lists the invitation codes of their own events", async () => {
	const [own, other] = [await createEvent(), await createEvent()];
	const eventAdmin = await signInAs((await createTestUser({ role: "eventAdmin", permissions: JSON.stringify([own.id]) })).id);
	const admin = await signInAs((await createTestUser({ role: "admin" })).id);

	const all = Object.keys(CODES).sort();
	const active = Object.entries(CODES)
		.filter(([, code]) => !("isActive" in code))
		.map(([name]) => name)
		.sort();
	const disabled = all.filter(name => !active.includes(name));

	for (const [filter, expected] of [
		[{}, all],
		[{ isActive: "true" }, active],
		[{ isActive: "false" }, disabled]
	] as [Record<string, string>, string[]][]) {
		assert.deepEqual(await listNames(eventAdmin, filter), expected, "without an event, only their own");
		assert.deepEqual(await listNames(eventAdmin, { ...filter, eventId: own.id }), expected);
		assert.deepEqual(await listNames(eventAdmin, { ...filter, eventId: other.id }), [], "another event by its ID");
		assert.deepEqual(await listNames(eventAdmin, { ...filter, ticketId: other.ticketId }), [], "another event by its ticket");
		assert.deepEqual(await listNames(eventAdmin, { ...filter, eventId: other.id, ticketId: other.ticketId }), [], "another event by both");
		assert.deepEqual(await listNames(admin, { ...filter, eventId: other.id }), expected, "an admin still sees every event");
	}
});
