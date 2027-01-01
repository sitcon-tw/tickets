import { rateLimitConfig } from "#config/security";
import { authRequestHeaders, CLIENT_IP_HEADER, getClientIP } from "#lib/client-ip";
import rateLimit from "@fastify/rate-limit";
import assert from "assert/strict";
import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { afterEach, test } from "node:test";

const CONNECTION = "10.0.0.5";
const nodeEnv = process.env.NODE_ENV;

afterEach(() => {
	if (nodeEnv === undefined) delete process.env.NODE_ENV;
	else process.env.NODE_ENV = nodeEnv;
});

/** The configured limits with `max` lowered to 2, on one route with the global limit and one with its own limit. */
async function buildLimitedApp(): Promise<FastifyInstance> {
	const app = Fastify();
	await app.register(rateLimit, { ...rateLimitConfig.global, max: 2 });
	app.get("/", request => ({ ip: getClientIP(request), auth: authRequestHeaders(request).get(CLIENT_IP_HEADER) }));
	app.get("/auth", { config: { rateLimit: { ...rateLimitConfig.auth, max: 2 } } }, () => "ok");
	return app;
}

async function resolvedIP(headers: Record<string, string | string[]>, remoteAddress = CONNECTION): Promise<string> {
	const app = await buildLimitedApp();
	const response = await app.inject({ url: "/", headers, remoteAddress });
	return response.json<{ ip: string }>().ip;
}

/** Whether each request was let through, when sent in order to the same server */
async function accepted(requests: { headers?: Record<string, string>; remoteAddress?: string }[], url = "/"): Promise<boolean[]> {
	const app = await buildLimitedApp();
	const results: boolean[] = [];
	for (const request of requests) results.push((await app.inject({ url, remoteAddress: CONNECTION, ...request })).statusCode === 200);
	return results;
}

const from = (ip: string, headers: Record<string, string> = {}) => ({ headers: { "cf-connecting-ip": ip, ...headers } });

void test("the client IP is the address in CF-Connecting-IP", async () => {
	assert.equal(await resolvedIP({ "cf-connecting-ip": "203.0.113.10" }), "203.0.113.10");
	assert.equal(await resolvedIP({ "cf-connecting-ip": "2001:db8::1" }), "2001:db8::1");
});

void test("different notations of one address give the same client IP", async () => {
	assert.equal(await resolvedIP({ "cf-connecting-ip": "::ffff:203.0.113.10" }), "203.0.113.10");
	assert.equal(await resolvedIP({ "cf-connecting-ip": "::FFFF:cb00:710a" }), "203.0.113.10");
	assert.equal(await resolvedIP({ "cf-connecting-ip": "2001:DB8:0:0:0:0:0:1" }), "2001:db8::1");
	assert.equal(await resolvedIP({}, "::ffff:10.0.0.5"), "10.0.0.5");
});

void test("without CF-Connecting-IP the client IP is the address of the connection", async () => {
	assert.equal(await resolvedIP({}), CONNECTION);
	assert.equal(await resolvedIP({ "x-forwarded-for": "203.0.113.10", "x-real-ip": "203.0.113.11", forwarded: "for=203.0.113.12" }), CONNECTION);
});

void test("a CF-Connecting-IP that is not exactly one IP address is not used", async () => {
	for (const value of ["", "unknown", "203.0.113", "203.0.113.10:443", "203.0.113.10, 203.0.113.11", "[2001:db8::1]", "2001:db8::/64"]) {
		assert.equal(await resolvedIP({ "cf-connecting-ip": value }), CONNECTION, value);
	}
	assert.equal(await resolvedIP({ "cf-connecting-ip": ["203.0.113.10", "203.0.113.11"] }), CONNECTION);
});

void test("requests from one client IP share a limit and other client IPs are not affected", async () => {
	for (const url of ["/", "/auth"]) {
		const requests = [from("203.0.113.10"), from("203.0.113.10"), from("203.0.113.10"), from("203.0.113.11")];
		assert.deepEqual(await accepted(requests, url), [true, true, false, true], url);
	}
});

void test("other forwarding headers do not change which limit a request counts towards", async () => {
	for (const url of ["/", "/auth"]) {
		const requests = [1, 2, 3].map(n => from("203.0.113.10", { "x-forwarded-for": `198.51.100.${n}`, "x-real-ip": `198.51.100.${n}` }));
		assert.deepEqual(await accepted(requests, url), [true, true, false], url);
	}
	const withoutCloudflare = [1, 2, 3].map(n => ({ headers: { "x-forwarded-for": `198.51.100.${n}`, "x-real-ip": `198.51.100.${n}` } }));
	assert.deepEqual(await accepted(withoutCloudflare), [true, true, false]);
});

void test("requests without CF-Connecting-IP are limited per connection address", async () => {
	assert.deepEqual(await accepted([{}, {}, {}, { remoteAddress: "10.0.0.6" }]), [true, true, false, true]);
});

void test("addresses in one IPv6 /64 share a limit", async () => {
	const requests = [from("2001:db8:0:1::1"), from("2001:db8:0:1::2"), from("2001:db8:0:1:ffff::3"), from("2001:db8:0:2::1")];
	assert.deepEqual(await accepted(requests), [true, true, false, true]);
});

void test("only local connections in development are exempt from the limits", async () => {
	const local = [1, 2, 3].map(() => ({ remoteAddress: "127.0.0.1" }));
	const claimsLocal = [1, 2, 3].map(() => ({ headers: { "x-forwarded-for": "127.0.0.1" } }));

	process.env.NODE_ENV = "development";
	assert.deepEqual(await accepted(local), [true, true, true]);
	assert.deepEqual(await accepted(claimsLocal), [true, true, false]);

	process.env.NODE_ENV = "production";
	assert.deepEqual(await accepted(local), [true, true, false]);
});

void test("the client IP passed to Better Auth replaces a value sent with the request", async () => {
	const app = await buildLimitedApp();
	const withCloudflare = await app.inject({ url: "/", headers: { "cf-connecting-ip": "203.0.113.10", [CLIENT_IP_HEADER]: "198.51.100.1" } });
	assert.equal(withCloudflare.json<{ auth: string }>().auth, "203.0.113.10");
	const direct = await app.inject({ url: "/", remoteAddress: CONNECTION, headers: { [CLIENT_IP_HEADER]: "198.51.100.1" } });
	assert.equal(direct.json<{ auth: string }>().auth, CONNECTION);
});
