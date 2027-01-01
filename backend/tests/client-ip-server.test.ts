import prisma from "#config/database";
import { CLIENT_IP_HEADER } from "#lib/client-ip";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { magicLink } from "better-auth/plugins";
import assert from "assert/strict";
import { randomInt, randomUUID } from "crypto";
import { after, before, test } from "node:test";
import { assertTestDatabase, createTestUser } from "./helpers/app";
import { FRONTEND_URI, startServer, TURNSTILE_TOKEN } from "./helpers/server";

const RATE_LIMIT_MAX = 20;
const DAILY_EMAILS_PER_IP = 50;
/** Only used here, so that everything these tests leave behind can be found and deleted */
const EMAIL_DOMAIN = "client-ip-server-test.example.com";

const userIds: string[] = [];
let server: Awaited<ReturnType<typeof startServer>>;

assertTestDatabase();

before(async () => {
	server = await startServer({ RATE_LIMIT_MAX: String(RATE_LIMIT_MAX) });
});

after(async () => {
	await server?.stop();
	await prisma.magicLinkAttempt.deleteMany({ where: { email: { endsWith: `@${EMAIL_DOMAIN}` } } });
	await prisma.verification.deleteMany({ where: { value: { contains: `@${EMAIL_DOMAIN}` } } });
	await prisma.user.deleteMany({ where: { id: { in: userIds } } });
	await prisma.$disconnect();
});

/** A new address for every use, because the limits remember earlier requests */
function newIP(): string {
	return `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
}

/** What a visitor at `ip` sends through Cloudflare, with a different address in every other header that may carry one */
function visitorHeaders(ip: string): Record<string, string> {
	return { "cf-connecting-ip": ip, "x-forwarded-for": newIP(), "x-real-ip": newIP(), [CLIENT_IP_HEADER]: newIP() };
}

/**
 * Asks for a login email for a new account. The server has no email service, so an accepted request still ends in an error,
 * but by then it has been recorded as a login email sent to `recordedIP`.
 */
async function requestLoginEmail(ip: string): Promise<{ status: number; message: string; recordedIP?: string | null }> {
	const email = `${randomUUID()}@${EMAIL_DOMAIN}`;
	const response = await fetch(`${server.url}/api/auth/sign-in/magic-link`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: FRONTEND_URI, ...visitorHeaders(ip) },
		body: JSON.stringify({ email, turnstileToken: TURNSTILE_TOKEN })
	});
	const attempt = await prisma.magicLinkAttempt.findFirst({ where: { email } });
	return { status: response.status, message: await response.text(), recordedIP: attempt?.ipAddress };
}

/** The token from a login email for this account, without sending the email */
async function createLoginToken(email: string): Promise<string> {
	let token = "";
	const auth = betterAuth({
		database: prismaAdapter(prisma, { provider: "postgresql" }),
		secret: process.env.BETTER_AUTH_SECRET,
		baseURL: server.url,
		plugins: [magicLink({ sendMagicLink: data => void (token = data.token) })]
	});
	await auth.api.signInMagicLink({ body: { email }, headers: new Headers() });
	return token;
}

/** Logs in with a login link and returns the IP address stored with the new session */
async function loginAndGetSessionIP(headers: Record<string, string>): Promise<string | null> {
	const user = await createTestUser();
	userIds.push(user.id);
	const response = await fetch(`${server.url}/api/auth/magic-link/verify?token=${await createLoginToken(user.email)}`, { headers, redirect: "manual" });
	assert.match(response.headers.get("location") ?? "", /status=success/);
	return (await prisma.session.findFirstOrThrow({ where: { userId: user.id } })).ipAddress;
}

void test("the server limits requests per client IP", async () => {
	const ip = newIP();
	const get = (from: string) => fetch(`${server.url}/api/events`, { headers: visitorHeaders(from) });

	for (let i = 0; i < RATE_LIMIT_MAX; i++) assert.equal((await get(ip)).status, 200);
	assert.equal((await get(ip)).status, 429);
	assert.equal((await get(newIP())).status, 200);
});

void test("login email requests are limited per client IP", async () => {
	const ip = newIP();
	for (let i = 0; i < 5; i++) assert.equal((await requestLoginEmail(ip)).recordedIP, ip);

	const refused = await requestLoginEmail(ip);
	assert.equal(refused.status, 429);
	assert.equal(refused.recordedIP, undefined);

	const otherIP = newIP();
	assert.equal((await requestLoginEmail(otherIP)).recordedIP, otherIP);
});

void test("the daily login email limit counts emails per client IP", async () => {
	const ip = newIP();
	const earlier = Array.from({ length: DAILY_EMAILS_PER_IP - 1 }, () => ({ email: `${randomUUID()}@${EMAIL_DOMAIN}`, ipAddress: ip }));
	await prisma.magicLinkAttempt.createMany({ data: earlier });
	assert.equal((await requestLoginEmail(ip)).recordedIP, ip);

	const refused = await requestLoginEmail(ip);
	assert.equal(refused.status, 429);
	assert.match(refused.message, /您今日已達到發送登入信的次數上限/);

	const otherIP = newIP();
	assert.equal((await requestLoginEmail(otherIP)).recordedIP, otherIP);
});

void test("a session stores the client IP it was created from", async () => {
	const ip = newIP();
	assert.equal(await loginAndGetSessionIP(visitorHeaders(ip)), ip);
});

void test("a session created without CF-Connecting-IP stores the address of the connection", async () => {
	const { "cf-connecting-ip": _, ...headers } = visitorHeaders(newIP());
	assert.equal(await loginAndGetSessionIP(headers), "127.0.0.1");
});
