import prisma from "#config/database";
import type { Referral, Registration, User } from "#prisma/generated/prisma/client";
import { randomUUID } from "crypto";
import { assertTestDatabase, createTestUser } from "./app";

/** An event with one general ticket that is on sale */
export async function createTestEvent(): Promise<{ id: string; ticketId: string }> {
	assertTestDatabase();
	const event = await prisma.event.create({
		data: {
			name: { "zh-Hant": "測試活動", en: "Test event" },
			startDate: new Date("2099-03-01T01:00:00Z"),
			endDate: new Date("2099-03-01T09:00:00Z"),
			tickets: { create: { name: { "zh-Hant": "一般票", en: "General" }, price: 0, quantity: 1000 } }
		},
		include: { tickets: true }
	});
	return { id: event.id, ticketId: event.tickets[0].id };
}

export type TestEvent = Awaited<ReturnType<typeof createTestEvent>>;

export async function register(user: User, event: TestEvent, data: { status?: string; createdAt?: Date } = {}): Promise<Registration> {
	assertTestDatabase();
	return prisma.registration.create({ data: { userId: user.id, eventId: event.id, ticketId: event.ticketId, email: user.email, formData: "{}", ...data } });
}

export async function cancel(registration: Registration): Promise<void> {
	assertTestDatabase();
	await prisma.registration.update({ where: { id: registration.id }, data: { status: "cancelled" } });
	await prisma.referralUsage.deleteMany({ where: { registrationId: registration.id } });
}

/** A code as the backend from before 20270102 creates it: it only knows the registration */
export async function createOldCode(registration: Registration, data: { id?: string; createdAt?: Date; isActive?: boolean } = {}): Promise<Referral> {
	assertTestDatabase();
	return prisma.referral.create({ data: { code: randomUUID().slice(0, 8).toUpperCase(), registrationId: registration.id, eventId: registration.eventId, ...data } });
}

/** Register a new person, or the given one, with someone's referral code */
export async function registerWithCode(referral: Referral, event: TestEvent, user?: User): Promise<Registration> {
	const registration = await register(user ?? (await createTestUser()), event);
	await prisma.referralUsage.create({ data: { referralId: referral.id, registrationId: registration.id, eventId: event.id } });
	return registration;
}
