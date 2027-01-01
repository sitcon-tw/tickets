import prisma from "#config/database";
import { resolveRegistrationAnswers } from "#utils/validation";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { DEMO_EVENT_ID, seedDemoData } from "../prisma/seed-data";
import { assertTestDatabase } from "./helpers/app";

async function removeDemoData(): Promise<void> {
	assertTestDatabase();
	await prisma.registration.deleteMany({ where: { eventId: DEMO_EVENT_ID } });
	await prisma.event.deleteMany({ where: { id: DEMO_EVENT_ID } });
	await prisma.user.deleteMany({ where: { id: { startsWith: "demo-user-" } } });
	await prisma.role.deleteMany({ where: { id: { startsWith: "demo-role-" } } });
}

beforeEach(removeDemoData);
after(async () => {
	await removeDemoData();
	await prisma.$disconnect();
});

void test("seat and invitation code counts match the confirmed registrations", async () => {
	await seedDemoData(prisma);

	const tickets = await prisma.ticket.findMany({ where: { eventId: DEMO_EVENT_ID }, include: { registrations: { where: { status: "confirmed" } } } });
	assert.equal(tickets.length, 3);
	for (const ticket of tickets) assert.equal(ticket.soldCount, ticket.registrations.length, ticket.id);

	const codes = await prisma.invitationCode.findMany({ where: { ticket: { eventId: DEMO_EVENT_ID } }, include: { registrations: { where: { status: "confirmed" } } } });
	assert.equal(codes.length, 1);
	for (const code of codes) assert.equal(code.usedCount, code.registrations.length, code.code);
});

void test("referral usages match `referredBy` and cancelled registrations have none", async () => {
	await seedDemoData(prisma);

	const registrations = await prisma.registration.findMany({
		where: { eventId: DEMO_EVENT_ID, referredBy: { not: null } },
		include: { referralUsage: { include: { referral: true } } }
	});
	assert.ok(registrations.some(registration => registration.status === "cancelled"));
	for (const { id, status, referredBy, referralUsage } of registrations) {
		assert.deepEqual(
			referralUsage.map(usage => usage.referral.registrationId),
			status === "confirmed" ? [referredBy] : [],
			id
		);
	}

	const dave = await prisma.registration.findMany({ where: { userId: "demo-user-dave" }, include: { referral: true }, orderBy: { createdAt: "asc" } });
	assert.deepEqual(
		dave.map(({ status, referral }) => [status, referral?.code]),
		[
			["cancelled", "DAVE01"],
			["confirmed", "DAVE02"]
		]
	);
});

void test("stored answers are valid for the registration form", async () => {
	await seedDemoData(prisma);

	const fields = await prisma.eventFormFields.findMany({ where: { eventId: DEMO_EVENT_ID }, orderBy: { order: "asc" } });
	const registrations = await prisma.registration.findMany({ where: { eventId: DEMO_EVENT_ID } });
	assert.equal(registrations.length, 5);
	for (const { id, ticketId, formData } of registrations) {
		const submitted = JSON.parse(formData ?? "{}") as Record<string, unknown>;
		assert.deepEqual(resolveRegistrationAnswers(fields, ticketId, submitted), { errors: null, answers: submitted }, id);
	}
});

void test("only the invited ticket is on sale unless `saleOpen` is set, and the event is after the sale", async () => {
	for (const saleOpen of [false, true]) {
		await removeDemoData();
		const now = new Date();
		await seedDemoData(prisma, { saleOpen, now });

		const event = await prisma.event.findUniqueOrThrow({ where: { id: DEMO_EVENT_ID }, include: { tickets: { orderBy: { order: "asc" } } } });
		assert.deepEqual(
			event.tickets.map(ticket => [ticket.requireInviteCode, ticket.saleStart! <= now]),
			[
				[false, saleOpen],
				[false, saleOpen],
				[true, true]
			]
		);
		for (const ticket of event.tickets) assert.ok(ticket.saleEnd! > now && ticket.saleEnd! < event.startDate, ticket.id);
	}
});
