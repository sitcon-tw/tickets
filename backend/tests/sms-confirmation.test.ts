import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prisma } from "#prisma/generated/prisma/client";
import { confirmCurrentCode } from "../lib/sms-confirmation";

function fixture(id: string, expiresAt: Date, count = 1) {
	const calls: string[] = [];
	const tx = {
		$executeRaw() {
			calls.push("lock");
		},
		smsVerification: {
			findFirst(query: unknown) {
				calls.push("read");
				assert.deepEqual(query, { where: { userId: "user", phoneNumber: "phone", sent: true }, orderBy: { createdAt: "desc" } });
				return { id, expiresAt, attempts: 5 };
			},
			updateMany({ where, data }: { where: Prisma.SmsVerificationWhereInput; data: unknown }) {
				calls.push("confirm");
				assert.deepEqual(data, { verified: true });
				assert.deepEqual(where, { id: "original", sent: true, expiresAt: { gt: new Date() }, verified: false, user: { phoneVerified: false } });
				return { count };
			}
		}
	} as unknown as Prisma.TransactionClient;
	return { calls, confirm: () => confirmCurrentCode(tx, "user", "phone", "original") };
}

void test("a successful resend supersedes an outstanding confirmation", async () => {
	const { calls, confirm } = fixture("replacement", new Date(Date.now() + 60000));
	assert.equal(await confirm(), "superseded");
	assert.deepEqual(calls, ["lock", "lock", "read"]);
});

void test("an outstanding confirmation stops at the expiration boundary", async t => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	const { calls, confirm } = fixture("original", new Date(1000));
	assert.equal(await confirm(), "expired");
	assert.deepEqual(calls, ["lock", "lock", "read"]);
});

void test("a current fifth attempt can complete exactly once", async t => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	const { calls, confirm } = fixture("original", new Date(2000));
	assert.equal(await confirm(), "confirmed");
	assert.deepEqual(calls, ["lock", "lock", "read", "confirm"]);
	assert.equal(await fixture("original", new Date(2000), 0).confirm(), "already_verified");
});
