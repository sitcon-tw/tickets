import prisma from "#config/database";
import { normalizeReferralCode, referralOwnerId } from "#utils/referral";

/** Why a code can't be used, in words meant for the person who entered it */
export const REFERRAL_CODE_ERRORS = {
	invalid: "無效的推薦碼",
	own: "不能使用自己的推薦碼"
} as const;

export interface UsableReferral {
	id: string;
	code: string;
	/** The owner's registration, if any. Staff only: registration ids must never be shown to other people. */
	registrationId: string | null;
	referrerName: string | null;
}

type ReferralLookup = { error: keyof typeof REFERRAL_CODE_ERRORS; referral: null } | { error: null; referral: UsableReferral };

/**
 * Look up a code that `userId` (null = not signed in) typed or got from a link. Everything that accepts a code uses this.
 * The owner doesn't need a ticket. All codes of a person count as their own, also older ones they no longer see.
 */
export async function findUsableReferral(code: string, eventId: string, userId: string | null): Promise<ReferralLookup> {
	const referral = await prisma.referral.findFirst({
		where: { code: normalizeReferralCode(code), eventId, isActive: true },
		select: {
			id: true,
			code: true,
			registrationId: true,
			userId: true,
			user: { select: { name: true } },
			registration: { select: { userId: true, user: { select: { name: true } } } }
		}
	});

	const ownerId = referral && referralOwnerId(referral);
	if (!ownerId) return { error: "invalid", referral: null };
	if (ownerId === userId) return { error: "own", referral: null };

	const { id, code: storedCode, registrationId } = referral;
	const owner = referral.user ?? referral.registration?.user;
	return { error: null, referral: { id, code: storedCode, registrationId, referrerName: owner?.name ?? null } };
}

/** Remember which code an account came from. A later code replaces an earlier one. */
export async function saveReferralSource(userId: string, eventId: string, referralId: string): Promise<void> {
	await prisma.referralSource.upsert({
		where: { userId_eventId: { userId, eventId } },
		create: { userId, eventId, referralId },
		update: { referralId }
	});
}

/** The code an account came from, or null when there is none that can still be used */
export async function getReferralSource(userId: string, eventId: string): Promise<UsableReferral | null> {
	const source = await prisma.referralSource.findUnique({
		where: { userId_eventId: { userId, eventId } },
		select: { referral: { select: { code: true } } }
	});
	return source && (await findUsableReferral(source.referral.code, eventId, userId)).referral;
}
