import prisma from "#config/database";
import type { Prisma, Referral } from "#prisma/generated/prisma/client";
import { isPrismaErrorCode, isUniqueConstraintError } from "#utils/prisma-errors";
import type { AdminReferrer } from "@sitcontix/types";
import crypto from "crypto";

/** Uppercase letters and digits without the ones that are easy to mix up (0 O 1 I L) */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;

const MAX_ATTEMPTS = 10;

const generateReferralCode = (): string => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join("");

/** Codes are stored in uppercase. Use this on every code a person typed or that came from a link. */
export const normalizeReferralCode = (input: string): string => input.trim().toUpperCase();

/** Who a code belongs to. Codes created by a backend from before 20270102 only know their registration. */
export const referralOwnerId = (referral: { userId: string | null; registration?: { userId: string } | null }): string | null => referral.userId ?? referral.registration?.userId ?? null;

/** Every code a person has for an event, including older ones that are no longer shown to them (same rule as `referralOwnerId`) */
export const ownedReferralsWhere = (userId: string, eventId: string): Prisma.ReferralWhereInput => ({
	eventId,
	OR: [{ userId }, { userId: null, registration: { userId } }]
});

interface ReferralCandidate {
	id: string;
	createdAt: Date;
	registration: { status: string } | null;
}

/** Which of someone's codes to show: the one of their current ticket, otherwise the newest. Same order as the 20270102 migration. */
const preferredFirst = (a: ReferralCandidate, b: ReferralCandidate): number =>
	Number(b.registration?.status === "confirmed") - Number(a.registration?.status === "confirmed") || b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1);

/**
 * The one code shown to a person for an event, created on first use. It stays the same when they cancel and register
 * again. An inactive code is returned as it is, so check `isActive` before showing it.
 *
 * Don't call this inside a transaction: it recovers from unique constraint violations, which abort a PostgreSQL transaction.
 */
export async function getOrCreateReferral(userId: string, eventId: string): Promise<Referral> {
	const primaryKey = `${eventId}:${userId}`;

	for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
		const primary = await prisma.referral.findUnique({ where: { primaryKey }, include: { registration: { select: { status: true } } } });
		if (primary) {
			const { registration, ...referral } = primary;
			return registration?.status === "confirmed" ? referral : linkToTicket(referral, userId);
		}

		// Codes created by an older backend, during a deployment or after a rollback, have no primaryKey yet
		const existing = await prisma.referral.findMany({
			where: { ...ownedReferralsWhere(userId, eventId), isActive: true },
			select: { id: true, createdAt: true, registration: { select: { status: true } } }
		});

		try {
			if (existing.length > 0) {
				const [{ id }] = existing.sort(preferredFirst);
				await prisma.referral.updateMany({ where: { id, primaryKey: null }, data: { userId, primaryKey } });
			} else {
				await prisma.referral.create({ data: { code: generateReferralCode(), userId, primaryKey, eventId } });
			}
		} catch (error) {
			// Another request was first, or the generated code is taken. Either way the next round sorts it out.
			if (!isUniqueConstraintError(error)) throw error;
		}
	}

	throw new Error(`Could not get a referral code after ${MAX_ATTEMPTS} attempts`);
}

/**
 * Point a code at its owner's current registration. Nothing here needs the link, but a backend from before 20270102
 * finds codes through it, so after a rollback ticket holders keep the same code.
 */
async function linkToTicket(referral: Referral, userId: string): Promise<Referral> {
	const registration = await prisma.registration.findFirst({
		where: { userId, eventId: referral.eventId, status: "confirmed", referral: null },
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		select: { id: true }
	});
	if (!registration) return referral;

	try {
		return await prisma.referral.update({ where: { id: referral.id }, data: { registrationId: registration.id } });
	} catch (error) {
		// Something changed in the meantime: an older backend created a code for this registration (unique constraint),
		// or staff deleted the registration (P2003) or the code (P2025). None of that is a reason not to show the code.
		if (isUniqueConstraintError(error) || isPrismaErrorCode(error, "P2003") || isPrismaErrorCode(error, "P2025")) return referral;
		throw error;
	}
}

/** One person's referral result. `id`, `code` and `createdAt` are those of the code shown to them. */
export interface ReferralStanding extends AdminReferrer {
	/** Whether they have a confirmed registration for the event themselves */
	hasTicket: boolean;
	/** That registration. Only for staff: registration ids must never be shown to other people. */
	registrationId: string | null;
}

/** People without a ticket of their own are left out of the ranking and the draw until they get one */
export const isRanked = (standing: Pick<ReferralStanding, "hasTicket" | "referralCount">): boolean => standing.hasTicket && standing.referralCount > 0;

/**
 * Referral results of an event, best first. This is the only place that counts referrals.
 *
 * Counted per person, not per code: someone who cancelled and registered again can have several codes. A referral counts
 * while the referred person's registration is confirmed; inactive codes and people who used their own code don't count.
 * Everyone with a code is included, so filter with `isRanked` where only people with a rank belong.
 *
 * Reads whole tables of the event and joins them here: selecting relations or passing a list of ids exceeds the number
 * of parameters a query may have once there are tens of thousands of people.
 */
export async function getReferralStandings(eventId: string): Promise<ReferralStanding[]> {
	const [referrals, registrations, usages, users] = await Promise.all([
		prisma.referral.findMany({
			where: { eventId, isActive: true },
			select: { id: true, code: true, createdAt: true, userId: true, primaryKey: true, registrationId: true }
		}),
		prisma.registration.findMany({
			where: { eventId },
			orderBy: [{ createdAt: "asc" }, { id: "asc" }],
			select: { id: true, userId: true, status: true }
		}),
		prisma.referralUsage.findMany({ where: { eventId }, select: { referralId: true, registrationId: true } }),
		prisma.user.findMany({
			where: { OR: [{ referrals: { some: { eventId } } }, { registrations: { some: { eventId, referral: { isNot: null } } } }] },
			select: { id: true, name: true, email: true }
		})
	]);

	const registrationsById = new Map(registrations.map(registration => [registration.id, registration]));
	const confirmed = registrations.filter(({ status }) => status === "confirmed");
	// The newest one, should someone have several
	const ticketOf = new Map(confirmed.map(({ id, userId }) => [userId, id]));
	const confirmedIds = new Set(confirmed.map(({ id }) => id));

	const codesOf = new Map<string, (ReferralCandidate & { code: string; primaryKey: string | null })[]>();
	const ownerOf = new Map<string, string>();
	for (const { registrationId, ...referral } of referrals) {
		const registration = (registrationId !== null && registrationsById.get(registrationId)) || null;
		const ownerId = referralOwnerId({ userId: referral.userId, registration });
		if (ownerId === null) continue;
		ownerOf.set(referral.id, ownerId);
		const codes = codesOf.get(ownerId);
		if (codes) codes.push({ ...referral, registration });
		else codesOf.set(ownerId, [{ ...referral, registration }]);
	}

	const referredBy = new Map<string, Set<string>>();
	for (const { referralId, registrationId } of usages) {
		const ownerId = ownerOf.get(referralId);
		if (ownerId === undefined || !confirmedIds.has(registrationId) || registrationsById.get(registrationId)?.userId === ownerId) continue;
		const referred = referredBy.get(ownerId);
		if (referred) referred.add(registrationId);
		else referredBy.set(ownerId, new Set([registrationId]));
	}

	const standings = users.flatMap(({ id: userId, name, email }): ReferralStanding[] => {
		const codes = codesOf.get(userId);
		if (!codes) return [];
		const [{ id, code, createdAt }] = codes.sort((a, b) => Number(b.primaryKey !== null) - Number(a.primaryKey !== null) || preferredFirst(a, b));
		const registrationId = ticketOf.get(userId) ?? null;
		return [{ userId, name, email, id, code, createdAt, referralCount: referredBy.get(userId)?.size ?? 0, hasTicket: registrationId !== null, registrationId }];
	});

	return standings.sort((a, b) => b.referralCount - a.referralCount || a.createdAt.getTime() - b.createdAt.getTime() || (a.userId < b.userId ? -1 : 1));
}
