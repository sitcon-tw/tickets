import prisma from "#config/database";
import type { Prisma } from "#prisma/generated/prisma/client";
import { referralOwnerId } from "#utils/referral";

/**
 * Who referred a registration: the owner of the code it was made with (ReferralUsage). Don't use `Registration.referredBy`,
 * which is empty when the referrer had no registration and is only still written for a backend from before 20270102.
 */

/** Select this as a registration's `referralUsage` to use `referrerOf` */
export const referrerSelect = {
	referral: {
		select: {
			userId: true,
			user: { select: { email: true } },
			registration: { select: { userId: true, user: { select: { email: true } } } }
		}
	}
} satisfies Prisma.ReferralUsageSelect;

interface ReferredRegistration {
	userId: string;
	referralUsage: Prisma.ReferralUsageGetPayload<{ select: typeof referrerSelect }>[];
}

/** The person who referred a registration, or null. People who used their own code were not referred by anyone. */
export function referrerOf(registration: ReferredRegistration): { userId: string; email: string } | null {
	for (const { referral } of registration.referralUsage) {
		const userId = referralOwnerId(referral);
		const email = (referral.user ?? referral.registration?.user)?.email;
		if (userId && email && userId !== registration.userId) return { userId, email };
	}
	return null;
}

/**
 * The single referrals behind the numbers of `getReferralStandings`, oldest first. Same rules: the referred person's
 * registration is confirmed, the code is active, and it is not their own.
 */
export async function getCountedReferrals(eventIds: string[], usedAt?: Prisma.DateTimeFilter) {
	const usages = await prisma.referralUsage.findMany({
		where: { eventId: { in: eventIds }, usedAt, referral: { isActive: true }, registration: { status: "confirmed" } },
		orderBy: [{ usedAt: "asc" }, { id: "asc" }],
		select: {
			eventId: true,
			usedAt: true,
			referral: { select: { userId: true, registration: { select: { userId: true } } } },
			registration: { select: { id: true, userId: true, email: true, createdAt: true, user: { select: { name: true } } } }
		}
	});

	return usages.flatMap(({ referral, ...usage }) => {
		const referrerId = referralOwnerId(referral);
		return referrerId !== null && referrerId !== usage.registration.userId ? [{ ...usage, referrerId }] : [];
	});
}
