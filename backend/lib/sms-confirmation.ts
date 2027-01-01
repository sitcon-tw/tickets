import type { Prisma, SmsVerification } from "#prisma/generated/prisma/client";

// First key of the two-key advisory locks, so that an account and a phone number never share a lock
const ACCOUNT_LOCK = 1;
const PHONE_LOCK = 2;

/**
 * Make requests for the same account or the same phone number take turns until the transaction ends.
 * Always the account first, so two requests can never wait for each other. Use it in a READ COMMITTED transaction:
 * there, each query after the locks sees what the previous holder committed.
 */
export async function lockAccountAndPhone(tx: Prisma.TransactionClient, userId: string, phoneNumber: string): Promise<void> {
	await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACCOUNT_LOCK}::int, hashtext(${userId}))`;
	await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PHONE_LOCK}::int, hashtext(${phoneNumber}))`;
}

/** The newest code this account was actually sent for this number (a code whose delivery failed is skipped). */
export function latestSentCode(reader: Pick<Prisma.TransactionClient, "smsVerification">, userId: string, phoneNumber: string): Promise<SmsVerification | null> {
	return reader.smsVerification.findFirst({
		where: { userId, phoneNumber, sent: true },
		orderBy: { createdAt: "desc" }
	});
}

/** Recheck freshness under the same locks used to publish a successful resend.
 * The attempt was already counted, so a correct fifth try can still succeed.
 */
export async function confirmCurrentCode(tx: Prisma.TransactionClient, userId: string, phoneNumber: string, verificationId: string) {
	await lockAccountAndPhone(tx, userId, phoneNumber);
	const latest = await latestSentCode(tx, userId, phoneNumber);
	if (latest?.id !== verificationId) return "superseded";
	if (latest.expiresAt <= new Date()) return "expired";

	const confirmed = await tx.smsVerification.updateMany({
		where: { id: verificationId, sent: true, expiresAt: { gt: new Date() }, verified: false, user: { phoneVerified: false } },
		data: { verified: true }
	});
	return confirmed.count === 1 ? "confirmed" : "already_verified";
}
