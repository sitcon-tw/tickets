import prisma from "#config/database";
import type { Prisma, SmsVerification } from "#prisma/generated/prisma/client";
import { timingSafeEqual } from "crypto";

/** How many times one code can be tried. Every try counts, the correct one included. */
export const MAX_ATTEMPTS_PER_CODE = 5;

/**
 * How many tries an account gets on the codes sent in the last 24 hours: every try of a full day's codes,
 * since at most 3 codes a day are sent to an account.
 */
export const MAX_ATTEMPTS_PER_ACCOUNT_PER_DAY = 3 * MAX_ATTEMPTS_PER_CODE;

/**
 * The same for a phone number, over all accounts. 24 hours can cover two calendar days and so the codes of both.
 * Counting both keeps this from being stricter than the daily limit on sending.
 */
export const MAX_ATTEMPTS_PER_PHONE_PER_DAY = 6 * MAX_ATTEMPTS_PER_CODE;

const ATTEMPT_WINDOW_MS = 24 * 60 * 60 * 1000;

// First key of the two-key advisory locks, so that an account and a phone number never share a lock
const ACCOUNT_LOCK = 1;
const PHONE_LOCK = 2;

/** A client that can read the sms_verification table: the Prisma client itself, or a transaction. */
type Reader = Pick<Prisma.TransactionClient, "smsVerification">;

export type AttemptRefusal = "no_code" | "code_expired" | "code_used_up" | "daily_limit";

export type AttemptResult =
	/** The try is recorded; `remaining` and `remainingToday` are what is left after it, for this code and over all codes */
	| { status: "recorded"; verificationId: string; code: string; remaining: number; remainingToday: number }
	/** Nothing was recorded because there is no code to try */
	| { status: AttemptRefusal };

/**
 * Make requests for the same account or the same phone number take turns until the transaction ends.
 * Always the account first, so two requests can never wait for each other. Use it in a READ COMMITTED transaction:
 * there, each query after the locks sees what the previous holder committed.
 */
export async function lockAccountAndPhone(tx: Prisma.TransactionClient, userId: string, phoneNumber: string): Promise<void> {
	await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACCOUNT_LOCK}::int, hashtext(${userId}))`;
	await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PHONE_LOCK}::int, hashtext(${phoneNumber}))`;
}

async function countAttempts(reader: Reader, where: Pick<Prisma.SmsVerificationWhereInput, "userId" | "phoneNumber">): Promise<number> {
	const { _sum } = await reader.smsVerification.aggregate({
		where: { ...where, createdAt: { gt: new Date(Date.now() - ATTEMPT_WINDOW_MS) } },
		_sum: { attempts: true }
	});
	return _sum.attempts ?? 0;
}

/** Tries this account has left on this number: whichever of the two totals has fewer left. */
export async function remainingDailyAttempts(reader: Reader, userId: string, phoneNumber: string): Promise<number> {
	const accountLeft = Math.max(0, MAX_ATTEMPTS_PER_ACCOUNT_PER_DAY - (await countAttempts(reader, { userId })));
	const phoneLeft = Math.max(0, MAX_ATTEMPTS_PER_PHONE_PER_DAY - (await countAttempts(reader, { phoneNumber })));
	return Math.min(accountLeft, phoneLeft);
}

/** The newest code this account was actually sent for this number (a code whose delivery failed is skipped). */
function latestSentCode(reader: Reader, userId: string, phoneNumber: string): Promise<SmsVerification | null> {
	return reader.smsVerification.findFirst({
		where: { userId, phoneNumber, sent: true },
		orderBy: { createdAt: "desc" }
	});
}

/**
 * Why this account cannot try a code for this number right now, or null when the latest code may be tried.
 * The order is fixed so that every caller (the pre-check and the locked path) reports the same reason:
 * the daily limit is reported before a used-up or expired code, because once it is reached even a fresh
 * code could not be tried.
 */
function refusalFor(latest: SmsVerification | null, remainingToday: number): AttemptRefusal | null {
	if (!latest) return "no_code";
	if (remainingToday === 0) return "daily_limit";
	if (latest.verified || latest.attempts >= MAX_ATTEMPTS_PER_CODE) return "code_used_up";
	if (new Date() > latest.expiresAt) return "code_expired";
	return null;
}

/**
 * Record a try on the newest code sent to this account and number, and return that code to compare with.
 *
 * The try is committed before the caller sees the code, so whatever happens after the comparison cannot undo it.
 * Only the newest delivered code counts: when it is expired or used up, older ones are not considered.
 *
 * A quick read without the locks rejects codes that are already dead, so those requests do not queue on the
 * lock (and hold a pool connection) only to be refused. This pre-check can only reject early; anything it lets
 * through is re-checked under the locks, where the counts cannot be stale, before a try is actually recorded.
 */
export async function recordAttempt(userId: string, phoneNumber: string): Promise<AttemptResult> {
	const preLatest = await latestSentCode(prisma, userId, phoneNumber);
	const preRefusal = refusalFor(preLatest, preLatest ? await remainingDailyAttempts(prisma, userId, phoneNumber) : 0);
	if (preRefusal) return { status: preRefusal };

	return prisma.$transaction(
		async tx => {
			await lockAccountAndPhone(tx, userId, phoneNumber);

			const latest = await latestSentCode(tx, userId, phoneNumber);
			const remainingToday = latest ? await remainingDailyAttempts(tx, userId, phoneNumber) : 0;
			const refusal = refusalFor(latest, remainingToday);
			if (refusal || !latest) return { status: refusal ?? "no_code" };

			const { attempts } = await tx.smsVerification.update({
				where: { id: latest.id, attempts: { lt: MAX_ATTEMPTS_PER_CODE } },
				data: { attempts: { increment: 1 } },
				select: { attempts: true }
			});

			return {
				status: "recorded",
				verificationId: latest.id,
				code: latest.code,
				remaining: MAX_ATTEMPTS_PER_CODE - attempts,
				remainingToday: remainingToday - 1
			};
		},
		{ isolationLevel: "ReadCommitted" }
	);
}

/** Compare two codes in constant time. */
export function codesMatch(expected: string, actual: string): boolean {
	const a = Buffer.from(expected);
	const b = Buffer.from(actual);
	return a.length === b.length && timingSafeEqual(a, b);
}
