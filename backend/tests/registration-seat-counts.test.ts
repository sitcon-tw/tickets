import prisma from "#config/database";
import type { User } from "#prisma/generated/prisma/client";
import adminInvitationCodesRoutes from "#routes/admin/invitationCodes";
import adminRegistrationsRoutes from "#routes/admin/registrations";
import publicInvitationCodesRoutes from "#routes/public/invitationCodes";
import publicRegistrationsRoutes from "#routes/public/registrations";
import { releaseExpiredHolds } from "#utils/registration-hold";
import type { RegistrationStatus } from "@sitcontix/types";
import type { FastifyInstance } from "fastify";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { buildTestApp, createTestUser, signInAs } from "./helpers/app";

const USED_UP = "邀請碼已達使用上限";

let app: FastifyInstance;
let admin: Account;

before(async () => {
	// Registering sends a confirmation email when a provider is configured
	delete process.env.AWS_SES_REGION;
	delete process.env.MAILTRAP_TOKEN;

	app = await buildTestApp(async fastify => {
		await fastify.register(publicRegistrationsRoutes);
		await fastify.register(publicInvitationCodesRoutes);
		await fastify.register(adminRegistrationsRoutes, { prefix: "/admin" });
		await fastify.register(adminInvitationCodesRoutes, { prefix: "/admin" });
	});
	admin = await createAccount({ role: "admin" });
});

after(async () => {
	await app.close();
	await prisma.$disconnect();
});

interface Account {
	user: User;
	headers: { cookie: string };
}

async function createAccount(data?: Parameters<typeof createTestUser>[0]): Promise<Account> {
	const user = await createTestUser(data);
	return { user, headers: await signInAs(user.id) };
}

/** An event with a ticket that needs an invitation code, its code, and an open ticket that needs none */
async function createEvent({ usageLimit = 1, usedCount = 0 }: { usageLimit?: number; usedCount?: number } = {}) {
	const ticket = { price: 0, quantity: 100 };
	const event = await prisma.event.create({
		data: {
			name: { "zh-Hant": "測試活動", en: "Test event" },
			startDate: new Date("2099-03-01T01:00:00Z"),
			endDate: new Date("2099-03-01T09:00:00Z"),
			tickets: {
				create: [
					{ ...ticket, order: 0, name: { "zh-Hant": "邀請票", en: "Invited" }, requireInviteCode: true, invitationCodes: { create: { code: randomUUID(), usageLimit, usedCount } } },
					{ ...ticket, order: 1, name: { "zh-Hant": "一般票", en: "General" } }
				]
			}
		},
		include: { tickets: { orderBy: { order: "asc" }, include: { invitationCodes: true } } }
	});
	const [invited, general] = event.tickets;
	const [code] = invited.invitationCodes;
	return { id: event.id, ticketId: invited.id, openTicketId: general.id, codeId: code.id, code: code.code };
}

type TestEvent = Awaited<ReturnType<typeof createEvent>>;

async function request({ headers }: Account, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) {
	const response = await app.inject({ method, url, headers, ...(payload && { payload }) });
	return { url, status: response.statusCode, body: response.json() };
}

const register = (person: Account, event: TestEvent) => request(person, "POST", "/registrations", { eventId: event.id, ticketId: event.ticketId, invitationCode: event.code, formData: {} });
const hold = (person: Account, event: TestEvent, ticketId = event.ticketId) => request(person, "POST", "/registrations/hold", { eventId: event.id, ticketId, invitationCode: event.code });
const cancel = (person: Account, id: string) => request(person, "PUT", `/registrations/${id}/cancel`);
const setStatus = (id: string, status: RegistrationStatus) => request(admin, "PUT", `/admin/registrations/${id}`, { status });
const remove = (id: string) => request(admin, "DELETE", `/admin/registrations/${id}`);

/** Send a request that is expected to succeed, and return the id of the registration it created, if any */
async function succeeds(response: ReturnType<typeof request>): Promise<string> {
	const { status, body } = await response;
	assert.ok(status === 200 || status === 201, `${status} ${JSON.stringify(body)}`);
	return body.data?.id;
}

const activeRegistrations = (ticketId: string) => prisma.registration.count({ where: { ticketId, status: { not: "cancelled" } } });

/** `expected` people hold an invited ticket, and both the ticket and the code they all used say so */
async function assertSeats(event: TestEvent, expected: number, when = "") {
	const ticket = await prisma.ticket.findUniqueOrThrow({ where: { id: event.ticketId } });
	const code = await prisma.invitationCode.findUniqueOrThrow({ where: { id: event.codeId } });
	const counts = { when, registrations: await activeRegistrations(event.ticketId), soldCount: ticket.soldCount, usedCount: code.usedCount };
	assert.deepEqual(counts, { when, registrations: expected, soldCount: expected, usedCount: expected });
}

// ---------------------------------------------------------------------------
// One change at a time
// ---------------------------------------------------------------------------

void test("every change an admin makes to a registration keeps the ticket and the invitation code in step", async () => {
	const event = await createEvent();
	const id = await succeeds(register(await createAccount(), event));
	await assertSeats(event, 1, "registered");

	const edits: [RegistrationStatus, number][] = [
		["cancelled", 0],
		["cancelled", 0],
		["confirmed", 1],
		["confirmed", 1],
		["pending", 1],
		["cancelled", 0],
		["pending", 1],
		["confirmed", 1]
	];
	for (const [status, seats] of edits) {
		await succeeds(setStatus(id, status));
		await assertSeats(event, seats, `set to ${status}`);
	}

	await succeeds(request(admin, "PUT", `/admin/registrations/${id}`, { formData: { nickname: "New" } }));
	await assertSeats(event, 1, "answers edited");

	await succeeds(remove(id));
	await assertSeats(event, 0, "deleted");
	assert.equal((await remove(id)).status, 404);
	await assertSeats(event, 0, "deleted again");
});

void test("deleting a cancelled registration does not give its seat back again", async () => {
	for (const cancelBy of ["registrant", "admin"]) {
		const event = await createEvent();
		const person = await createAccount();
		const id = await succeeds(register(person, event));
		await succeeds(cancelBy === "admin" ? setStatus(id, "cancelled") : cancel(person, id));
		await succeeds(remove(id));
		await assertSeats(event, 0, `cancelled by the ${cancelBy}`);
	}
});

void test("a single-use code works again after an admin cancels or deletes the registration that used it", async () => {
	for (const free of [(id: string) => setStatus(id, "cancelled"), remove]) {
		const event = await createEvent();
		const person = await createAccount();
		await succeeds(free(await succeeds(register(person, event))));

		await succeeds(register(person, event));
		await assertSeats(event, 1);
	}
});

void test("a single-use code is used up again after an admin restores the registration that used it", async () => {
	const event = await createEvent();
	const person = await createAccount();
	const id = await succeeds(register(person, event));
	await succeeds(cancel(person, id));
	await succeeds(setStatus(id, "confirmed"));

	const second = await register(await createAccount(), event);
	assert.equal(second.body.error?.message, USED_UP);
	await assertSeats(event, 1);

	await succeeds(cancel(person, id));
	await assertSeats(event, 0);
});

void test("an admin can restore a registration whose code is used up, and every use is counted", async () => {
	const event = await createEvent();
	const [first, second] = [await createAccount(), await createAccount()];
	const id = await succeeds(register(first, event));
	await succeeds(cancel(first, id));
	const secondId = await succeeds(register(second, event));

	await succeeds(setStatus(id, "confirmed"));
	await assertSeats(event, 2);

	// Still used up after one of the two gives it back
	await succeeds(cancel(second, secondId));
	await assertSeats(event, 1);
	assert.equal((await register(second, event)).body.error?.message, USED_UP);
});

void test("an admin can restore a registration whose code is disabled", async () => {
	const event = await createEvent();
	const id = await succeeds(register(await createAccount(), event));
	await succeeds(setStatus(id, "cancelled"));
	await succeeds(request(admin, "DELETE", `/admin/invitation-codes/${event.codeId}`));

	await succeeds(setStatus(id, "confirmed"));
	await assertSeats(event, 1);
});

void test("a registration without an invitation code only changes its ticket", async () => {
	const event = await createEvent();
	await succeeds(register(await createAccount(), event));
	const soldCount = async () => (await prisma.ticket.findUniqueOrThrow({ where: { id: event.openTicketId } })).soldCount;

	const person = await createAccount();
	const id = await succeeds(request(person, "POST", "/registrations", { eventId: event.id, ticketId: event.openTicketId, formData: {} }));
	assert.equal(await soldCount(), 1);

	const changes: [string, () => ReturnType<typeof request>, number][] = [
		["admin cancels", () => setStatus(id, "cancelled"), 0],
		["admin restores", () => setStatus(id, "confirmed"), 1],
		["registrant cancels", () => cancel(person, id), 0],
		["admin restores again", () => setStatus(id, "confirmed"), 1],
		["admin deletes", () => remove(id), 0]
	];
	for (const [title, change, expected] of changes) {
		await succeeds(change());
		assert.equal(await soldCount(), expected, title);
		await assertSeats(event, 1, title);
	}
});

void test("a held seat is counted until it is switched, cancelled, expired or deleted", async () => {
	const event = await createEvent();
	const person = await createAccount();

	await succeeds(hold(person, event));
	await assertSeats(event, 1, "held");
	const openHold = await succeeds(hold(person, event, event.openTicketId));
	await assertSeats(event, 0, "switched to the other ticket");
	await succeeds(cancel(person, openHold));

	const releases: Record<string, (id: string) => Promise<unknown>> = {
		"cancelled by the registrant": id => succeeds(cancel(person, id)),
		"cancelled by an admin": id => succeeds(setStatus(id, "cancelled")),
		"deleted by an admin": id => succeeds(remove(id)),
		expired: async id => {
			await prisma.registration.update({ where: { id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
			await releaseExpiredHolds();
		}
	};
	for (const [title, release] of Object.entries(releases)) {
		const id = await succeeds(hold(person, event));
		await assertSeats(event, 1, "held");
		await release(id);
		await assertSeats(event, 0, title);
	}

	await succeeds(hold(person, event));
	await succeeds(register(person, event));
	await assertSeats(event, 1, "completed");
});

// ---------------------------------------------------------------------------
// Several changes at the same time
// ---------------------------------------------------------------------------

const ROUNDS = 15;

/** `setup` prepares a round and returns the requests to send together */
const races: { title: string; usageLimit?: number; setup: (event: TestEvent, person: Account) => Promise<(() => ReturnType<typeof request>)[]> }[] = [
	{
		title: "an admin deletes a registration while its owner cancels it",
		setup: async (event, person) => {
			const id = await succeeds(register(person, event));
			return [() => remove(id), () => cancel(person, id)];
		}
	},
	{
		title: "two admins cancel a registration, and a third deletes it",
		setup: async (event, person) => {
			const id = await succeeds(register(person, event));
			return [() => setStatus(id, "cancelled"), () => setStatus(id, "cancelled"), () => remove(id)];
		}
	},
	{
		title: "one admin restores a registration while another sets it to cancelled",
		setup: async (event, person) => {
			const id = await succeeds(register(person, event));
			await succeeds(cancel(person, id));
			return [() => setStatus(id, "confirmed"), () => setStatus(id, "cancelled"), () => setStatus(id, "confirmed")];
		}
	},
	{
		title: "an admin restores a registration while someone else uses the same code",
		setup: async (event, person) => {
			const id = await succeeds(register(person, event));
			await succeeds(cancel(person, id));
			const other = await createAccount();
			return [() => setStatus(id, "confirmed"), () => register(other, event)];
		}
	},
	{
		title: "an admin deletes a held seat while it expires and its owner submits the form",
		setup: async (event, person) => {
			const id = await succeeds(hold(person, event));
			await prisma.registration.update({ where: { id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
			return [() => remove(id), () => register(person, event)];
		}
	},
	{
		title: "several people with the same code cancel while an admin cancels and deletes their registrations",
		usageLimit: 10,
		setup: async event => {
			const people = await Promise.all(Array.from({ length: 4 }, () => createAccount()));
			const ids: string[] = [];
			for (const person of people) ids.push(await succeeds(register(person, event)));
			return people.flatMap((person, i) => [() => cancel(person, ids[i]), () => (i % 2 ? remove(ids[i]) : setStatus(ids[i], "cancelled"))]);
		}
	}
];

for (const { title, usageLimit, setup } of races) {
	void test(`the counts are right when ${title}`, async () => {
		for (let round = 1; round <= ROUNDS; round++) {
			const event = await createEvent({ usageLimit });
			const requests = await setup(event, await createAccount());
			const responses = await Promise.all(requests.map(send => send()));

			// A registrant can be told to try again when requests collide. An admin can't, unless there was a deadlock.
			for (const { url, status, body } of responses) {
				if (url.startsWith("/admin/")) assert.ok(status === 200 || status === 404, `round ${round}: ${status} ${JSON.stringify(body)}`);
			}
			await assertSeats(event, await activeRegistrations(event.ticketId), `round ${round}`);
		}
	});
}

// ---------------------------------------------------------------------------
// Counts that were already wrong
// ---------------------------------------------------------------------------

void test("a used count below zero from before is shown as zero", async () => {
	const event = await createEvent({ usedCount: -1 });

	const list = await request(admin, "GET", `/admin/invitation-codes?eventId=${event.id}`);
	assert.equal(list.status, 200);
	assert.deepEqual(
		list.body.data.map(({ id, usedCount }: { id: string; usedCount: number }) => ({ id, usedCount })),
		[{ id: event.codeId, usedCount: 0 }]
	);

	const verified = await request(await createAccount(), "POST", "/invitation-codes/verify", { code: event.code, ticketId: event.ticketId });
	assert.equal(verified.status, 200);
	assert.equal(verified.body.data.valid, true);
	assert.equal(verified.body.data.invitationCode.usedCount, 0);
});
