import prisma from "#config/database";
import { generateVerificationCode } from "#lib/sms";
import type { SmsVerification, User } from "#prisma/generated/prisma/client";
import assert from "node:assert/strict";
import { after, afterEach, before, mock, test } from "node:test";
import { buildTestApp, createTestUser, signInAs } from "./helpers/app";

// Read when the modules below are loaded, hence the dynamic import
process.env.TURNSTILE_BYPASS_SECRET = "test-turnstile";
process.env.SMS_PROVIDER = "kot";
process.env.KOT_SMS_TOKEN = "test-token";
const { default: smsVerificationRoutes } = await import("#routes/public/smsVerification");

const CODE = "246810";
const WRONG_CODE = "135799";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const USED_UP = "驗證碼已失效，請重新發送";
const LAST_TRY_USED = "驗證碼錯誤次數過多，此驗證碼已失效，請重新發送";
const EXPIRED = "驗證碼已過期，請重新發送";
const DAILY_LIMIT = "驗證碼輸入次數已達上限，請稍後再試（最長 24 小時）";
const ALREADY_VERIFIED = "您的手機號碼已經驗證過了";
const triesLeft = (n: number) => `驗證碼錯誤，還可以再試 ${n} 次`;

let app: Awaited<ReturnType<typeof buildTestApp>>;

before(async () => {
	app = await buildTestApp(smsVerificationRoutes);
});

afterEach(() => mock.restoreAll());

after(async () => {
	await app.close();
	await prisma.$disconnect();
});

interface Account {
	user: User;
	headers: { cookie: string };
}

async function createAccount(data: Parameters<typeof createTestUser>[0] = {}): Promise<Account> {
	const user = await createTestUser(data);
	return { user, headers: await signInAs(user.id) };
}

/** A number no other test uses, so that tests don't add to each other's totals */
const newPhoneNumber = () =>
	`09${Math.floor(Math.random() * 1e8)
		.toString()
		.padStart(8, "0")}`;

/** Store a code as if it had been sent `ageMs` ago */
function storeCode(account: Account, phoneNumber: string, { ageMs = 0, ...data }: Partial<SmsVerification> & { ageMs?: number } = {}): Promise<SmsVerification> {
	const createdAt = new Date(Date.now() - ageMs);
	return prisma.smsVerification.create({
		data: { userId: account.user.id, phoneNumber, code: CODE, createdAt, expiresAt: new Date(createdAt.getTime() + 10 * MINUTE), ...data }
	});
}

async function verify(account: Account, phoneNumber: string, code: string): Promise<{ status: number; message: string }> {
	const response = await app.inject({ method: "POST", url: "/sms-verification/verify", headers: account.headers, payload: { phoneNumber, code } });
	const body = response.json<{ message?: string; error?: { message: string } }>();
	return { status: response.statusCode, message: body.message ?? body.error?.message ?? "" };
}

async function send(account: Account, phoneNumber: string, { deliver = true }: { deliver?: boolean } = {}): Promise<{ status: number; message: string; code?: string }> {
	let code: string | undefined;
	const fetchMock = mock.method(globalThis, "fetch", (_url: unknown, init: { body: string }) => {
		code = /\d{6}/.exec((JSON.parse(init.body) as { text: string }).text)?.[0];
		// deliver=false makes the SMS provider reply with an error, so delivery fails.
		return Promise.resolve(deliver ? new Response("{}") : new Response("provider error", { status: 502 }));
	});
	const response = await app.inject({
		method: "POST",
		url: "/sms-verification/send",
		headers: account.headers,
		payload: { phoneNumber, turnstileToken: "test-turnstile" }
	});
	fetchMock.mock.restore();
	const body = response.json<{ message?: string; error?: { message: string } }>();
	return { status: response.statusCode, message: body.message ?? body.error?.message ?? "", code };
}

const attemptsOf = async (...codes: SmsVerification[]) => {
	const rows = await prisma.smsVerification.findMany({ where: { id: { in: codes.map(code => code.id) } } });
	return rows.reduce((total, row) => total + row.attempts, 0);
};

const findUser = (account: Account) => prisma.user.findUniqueOrThrow({ where: { id: account.user.id } });

/** Whether the reply says if the code was right, i.e. the code was compared */
const wasCompared = ({ status, message }: { status: number; message: string }) => status === 200 || message.startsWith("驗證碼錯誤");

/** Midnight at the start of today, plus an offset in ms (negative lands on the previous calendar day). */
function startOfToday(offsetMs: number): Date {
	const date = new Date();
	date.setHours(0, 0, 0, 0);
	return new Date(date.getTime() + offsetMs);
}

void test("the correct code verifies the phone number", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	await storeCode(account, phoneNumber);

	assert.deepEqual(await verify(account, phoneNumber, CODE), { status: 200, message: "驗證成功" });

	const user = await findUser(account);
	assert.equal(user.phoneNumber, phoneNumber);
	assert.equal(user.phoneVerified, true);
});

void test("a code stops working after 5 wrong tries, and the replies count down", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	const sent = await storeCode(account, phoneNumber);

	const messages: string[] = [];
	for (let i = 0; i < 5; i++) messages.push((await verify(account, phoneNumber, WRONG_CODE)).message);
	assert.deepEqual(messages, [triesLeft(4), triesLeft(3), triesLeft(2), triesLeft(1), LAST_TRY_USED]);

	assert.deepEqual(await verify(account, phoneNumber, CODE), { status: 422, message: USED_UP });
	assert.equal((await findUser(account)).phoneVerified, false);
	assert.equal(await attemptsOf(sent), 5);
});

void test("the correct code still works on the 5th try", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	const sent = await storeCode(account, phoneNumber);

	for (let i = 0; i < 4; i++) await verify(account, phoneNumber, WRONG_CODE);

	assert.equal((await verify(account, phoneNumber, CODE)).status, 200);
	assert.equal((await findUser(account)).phoneVerified, true);
	assert.equal(await attemptsOf(sent), 5);
});

void test("sending a new code replaces the old one and starts a new count", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	const old = await storeCode(account, phoneNumber, { ageMs: 2 * MINUTE });
	for (let i = 0; i < 4; i++) await verify(account, phoneNumber, WRONG_CODE);

	const sent = await send(account, phoneNumber);
	assert.equal(sent.status, 200);
	assert.ok(sent.code);

	assert.equal((await verify(account, phoneNumber, CODE)).message, triesLeft(4));
	assert.equal(await attemptsOf(old), 4);
	assert.equal((await verify(account, phoneNumber, sent.code)).status, 200);
});

void test("an older code is not used when the newest one is expired or used up", async () => {
	const account = await createAccount();
	const expiredPhone = newPhoneNumber();
	await storeCode(account, expiredPhone, { ageMs: 5 * MINUTE });
	await storeCode(account, expiredPhone, { ageMs: 2 * MINUTE, code: "111111", expiresAt: new Date(Date.now() - MINUTE) });
	assert.deepEqual(await verify(account, expiredPhone, CODE), { status: 422, message: EXPIRED });

	const usedUpPhone = newPhoneNumber();
	await storeCode(account, usedUpPhone, { ageMs: 5 * MINUTE });
	await storeCode(account, usedUpPhone, { ageMs: 2 * MINUTE, code: "111111", attempts: 5 });
	assert.deepEqual(await verify(account, usedUpPhone, CODE), { status: 422, message: USED_UP });

	assert.equal((await findUser(account)).phoneVerified, false);
});

void test("an expired code is refused without counting a try", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	const sent = await storeCode(account, phoneNumber, { ageMs: 11 * MINUTE });

	assert.deepEqual(await verify(account, phoneNumber, CODE), { status: 422, message: EXPIRED });
	assert.equal(await attemptsOf(sent), 0);
});

void test("50 wrong tries at once are counted one by one up to 5", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	const sent = await storeCode(account, phoneNumber);

	const replies = await Promise.all(Array.from({ length: 50 }, () => verify(account, phoneNumber, WRONG_CODE)));

	assert.deepEqual(
		replies
			.filter(wasCompared)
			.map(reply => reply.message)
			.sort(),
		[triesLeft(1), triesLeft(2), triesLeft(3), triesLeft(4), LAST_TRY_USED].sort()
	);
	assert.ok(replies.every(reply => reply.status === 422));
	assert.equal(await attemptsOf(sent), 5);
});

void test("at most 5 of 50 tries at once are compared when one of them is correct", async () => {
	for (let round = 0; round < 10; round++) {
		const account = await createAccount();
		const phoneNumber = newPhoneNumber();
		const sent = await storeCode(account, phoneNumber);

		const replies = await Promise.all(Array.from({ length: 50 }, (_, i) => verify(account, phoneNumber, i === round * 5 ? CODE : WRONG_CODE)));

		const compared = replies.filter(wasCompared).length;
		assert.ok(compared <= 5, `round ${round}: ${compared} tries were compared`);
		assert.equal(await attemptsOf(sent), compared);
		assert.equal((await findUser(account)).phoneVerified, replies[round * 5].status === 200);
	}
});

void test("an account gets 15 tries on the codes sent in 24 hours, whatever the number", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	await storeCode(account, newPhoneNumber(), { ageMs: 25 * HOUR, attempts: 5 }); // too old to count
	await storeCode(account, newPhoneNumber(), { ageMs: 23 * HOUR, attempts: 5 });
	await storeCode(account, newPhoneNumber(), { ageMs: 22 * HOUR, attempts: 5 });
	await storeCode(account, newPhoneNumber(), { ageMs: 21 * HOUR, attempts: 3 });
	const sent = await storeCode(account, phoneNumber, { ageMs: 2 * MINUTE });

	assert.equal((await verify(account, phoneNumber, WRONG_CODE)).message, triesLeft(1));
	assert.equal((await verify(account, phoneNumber, WRONG_CODE)).message, DAILY_LIMIT);
	assert.deepEqual(await verify(account, phoneNumber, CODE), { status: 422, message: DAILY_LIMIT });
	assert.equal(await attemptsOf(sent), 2);
});

void test("a phone number gets 30 tries on the codes sent in 24 hours, over all accounts", async () => {
	const phoneNumber = newPhoneNumber();
	// Other accounts have used 29 of the number's 30 tries within the last 24 hours.
	const others = await Promise.all(Array.from({ length: 6 }, () => createAccount()));
	for (const [i, attempts] of [5, 5, 5, 5, 5, 4].entries()) await storeCode(others[i], phoneNumber, { ageMs: 22 * HOUR, attempts });

	const account = await createAccount();
	const sent = await storeCode(account, phoneNumber);

	assert.equal((await verify(account, phoneNumber, WRONG_CODE)).message, DAILY_LIMIT); // the 30th try
	assert.deepEqual(await verify(account, phoneNumber, CODE), { status: 422, message: DAILY_LIMIT });
	assert.equal(await attemptsOf(sent), 1);

	// The account itself is not blocked: another number still works
	const otherNumber = newPhoneNumber();
	await storeCode(account, otherNumber);
	assert.equal((await verify(account, otherNumber, CODE)).status, 200);
});

void test("a number can be used again on the next calendar day after all of a day's tries were used", async () => {
	const phoneNumber = newPhoneNumber();
	// Another account used a full day's worth of tries on this number late on the previous calendar day:
	// within the last 24 hours, but not on today's date, so it does not count against today's send limit.
	// At least 2 minutes ago, or the interval between two codes would apply right after midnight.
	const yesterdayLate = new Date(Math.min(startOfToday(-1).getTime(), Date.now() - 2 * MINUTE));
	for (let i = 0; i < 3; i++) await storeCode(await createAccount(), phoneNumber, { createdAt: yesterdayLate, attempts: 5 });

	const owner = await createAccount();
	const { status, code } = await send(owner, phoneNumber);
	assert.equal(status, 200);
	assert.ok(code);
	assert.equal((await verify(owner, phoneNumber, code)).status, 200);
	assert.equal((await findUser(owner)).phoneVerified, true);
});

void test("the totals also hold when several accounts or numbers are tried at once", async () => {
	const phoneNumber = newPhoneNumber();
	const accounts = await Promise.all([createAccount(), createAccount(), createAccount()]);
	// Other accounts have used 23 of the number's 30 tries, leaving 7.
	for (const attempts of [5, 5, 5, 5, 3]) await storeCode(await createAccount(), phoneNumber, { ageMs: 22 * HOUR, attempts });
	const sameNumber = await Promise.all(accounts.map(account => storeCode(account, phoneNumber)));
	await Promise.all(accounts.flatMap(account => Array.from({ length: 10 }, () => verify(account, phoneNumber, WRONG_CODE))));
	assert.equal(await attemptsOf(...sameNumber), 7);

	const account = await createAccount();
	const numbers = [newPhoneNumber(), newPhoneNumber(), newPhoneNumber()];
	await storeCode(account, newPhoneNumber(), { ageMs: 22 * HOUR, attempts: 5 });
	await storeCode(account, newPhoneNumber(), { ageMs: 21 * HOUR, attempts: 3 });
	const sameAccount = await Promise.all(numbers.map(number => storeCode(account, number)));
	await Promise.all(numbers.flatMap(number => Array.from({ length: 10 }, () => verify(account, number, WRONG_CODE))));
	assert.equal(await attemptsOf(...sameAccount), 7);
});

void test("no new code is sent once the tries are used up", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	// All in one code, so that the limit of 3 codes a day does not apply
	await storeCode(account, phoneNumber, { ageMs: 2 * MINUTE, attempts: 15 });

	assert.deepEqual(await send(account, phoneNumber), { status: 422, message: DAILY_LIMIT, code: undefined });
	assert.equal(await prisma.smsVerification.count({ where: { userId: account.user.id } }), 1);
});

void test("a code whose delivery fails does not replace the valid one, but still uses a send slot", async () => {
	const account = await createAccount();
	const phoneNumber = newPhoneNumber();
	const valid = await storeCode(account, phoneNumber, { ageMs: 2 * MINUTE });

	// A resend whose SMS delivery fails
	const failed = await send(account, phoneNumber, { deliver: false });
	assert.equal(failed.status, 500);

	// The earlier, still-valid code keeps working: the undelivered one is not treated as the latest
	assert.equal((await verify(account, phoneNumber, CODE)).status, 200);
	assert.equal(await attemptsOf(valid), 1);

	// The failed send still counts as a row (toward the daily send limit and the 60s interval)
	assert.equal(await prisma.smsVerification.count({ where: { userId: account.user.id, phoneNumber } }), 2);
});

void test("an account without a code for the number is refused and uses up nobody's tries", async () => {
	const owner = await createAccount();
	const phoneNumber = newPhoneNumber();
	const sent = await storeCode(owner, phoneNumber);

	const other = await createAccount();
	for (let i = 0; i < 20; i++) assert.equal((await verify(other, phoneNumber, CODE)).status, 422);

	assert.equal(await attemptsOf(sent), 0);
	assert.equal((await verify(owner, phoneNumber, CODE)).status, 200);
});

void test("an account that is already verified is told so and no try is counted", async () => {
	const phoneNumber = newPhoneNumber();
	const account = await createAccount({ phoneNumber, phoneVerified: true });
	const sent = await storeCode(account, phoneNumber);

	assert.deepEqual(await verify(account, phoneNumber, CODE), { status: 422, message: ALREADY_VERIFIED });
	assert.equal(await attemptsOf(sent), 0);
});

void test("verifying a number moves it from the account that had it", async () => {
	const phoneNumber = newPhoneNumber();
	const previous = await createAccount();
	await storeCode(previous, phoneNumber, { ageMs: 2 * MINUTE });
	assert.equal((await verify(previous, phoneNumber, CODE)).status, 200);

	const next = await createAccount();
	await storeCode(next, phoneNumber);
	assert.equal((await verify(next, phoneNumber, CODE)).status, 200);

	const [before, now] = [await findUser(previous), await findUser(next)];
	assert.deepEqual([before.phoneNumber, before.phoneVerified], [null, false]);
	assert.deepEqual([now.phoneNumber, now.phoneVerified], [phoneNumber, true]);

	// A code works once: the previous account needs a new one to get the number back
	assert.equal((await verify(previous, phoneNumber, CODE)).status, 422);
	assert.equal((await findUser(next)).phoneNumber, phoneNumber);
});

void test("a number ends up with one account when several verify it at once", async () => {
	for (let round = 0; round < 10; round++) {
		const phoneNumber = newPhoneNumber();
		const accounts = await Promise.all(Array.from({ length: 8 }, () => createAccount()));
		await Promise.all(accounts.map(account => storeCode(account, phoneNumber)));

		await Promise.all(accounts.map(account => verify(account, phoneNumber, CODE)));

		assert.equal(await prisma.user.count({ where: { phoneNumber, phoneVerified: true } }), 1);
	}
});

void test("many users can verify their own numbers at the same time", async () => {
	const jobs = await Promise.all(
		Array.from({ length: 30 }, async () => {
			const account = await createAccount();
			const phoneNumber = newPhoneNumber();
			await storeCode(account, phoneNumber);
			return { account, phoneNumber };
		})
	);

	const replies = await Promise.all(jobs.map(({ account, phoneNumber }) => verify(account, phoneNumber, CODE)));

	assert.deepEqual(
		replies.map(reply => reply.status),
		jobs.map(() => 200)
	);
});

void test("codes have 6 digits and do not depend on Math.random", () => {
	mock.method(Math, "random", () => 0.5);
	const codes = Array.from({ length: 200 }, generateVerificationCode);

	assert.ok(codes.every(code => /^\d{6}$/.test(code)));
	assert.ok(new Set(codes).size > 1);
});
