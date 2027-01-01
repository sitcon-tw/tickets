import prisma from "#config/database";
import type { Event, WebhookEndpoint } from "#prisma/generated/prisma/client";
import webhooksRoutes from "#routes/admin/webhooks";
import { dispatchWebhook, getFailedDeliveries, processWebhookRetries, resendConfirmedRegistrations, retryFailedDelivery } from "#utils/webhook";
import type { WebhookNotification } from "@sitcontix/types";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { gzipSync } from "node:zlib";
import { assertTestDatabase, buildTestApp, createTestUser, signInAs } from "./helpers/app";
import { ENDPOINT_HOST, resolveHost, startEndpoint, treatLoopbackAsPublic } from "./helpers/webhook-endpoint";
import type { ServerResponse } from "node:http";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";

const MINUTE_MS = 60 * 1000;
const NOT_PUBLIC_MESSAGE = "端點的主機名稱無法解析到公開的 IP 位址，請確認網址";
const LITERAL_NOT_PUBLIC_MESSAGE = "Webhook 網址不可使用非公開的 IP 位址";
const EVENT_TYPES = ["registration_confirmed", "registration_cancelled"];

const notification: WebhookNotification = {
	type: "registration_cancelled",
	event: { name: { "zh-Hant": "測試活動" }, slug: null },
	registration: { id: "example-registration", status: "cancelled", cancelled_at: "2027-01-01T00:00:00.000Z", token: "example-token" }
};

let event: Event;

assertTestDatabase();

beforeEach(async () => {
	await prisma.event.deleteMany();
	event = await prisma.event.create({ data: { name: { "zh-Hant": "測試活動" }, startDate: new Date("2027-03-01T01:00:00Z"), endDate: new Date("2027-03-01T09:00:00Z") } });
});

after(async () => {
	await prisma.event.deleteMany();
	await prisma.$disconnect();
});

const createWebhook = (url: string, data: Partial<WebhookEndpoint> = {}) => prisma.webhookEndpoint.create({ data: { eventId: event.id, url, eventTypes: EVENT_TYPES, ...data } });
const currentWebhook = () => prisma.webhookEndpoint.findUniqueOrThrow({ where: { eventId: event.id } });
const currentDelivery = () => prisma.webhookDelivery.findFirstOrThrow({ where: { webhook: { eventId: event.id } } });
const waitFor = async (condition: () => boolean | Promise<boolean>) => {
	while (!(await condition())) await setImmediate();
};
const createRegistrations = async (t: TestContext, count: number) => {
	const ticket = await prisma.ticket.create({ data: { eventId: event.id, name: { "zh-Hant": "一般票" }, price: 0, quantity: 20 } });
	const user = await createTestUser();
	t.after(() => prisma.user.delete({ where: { id: user.id } }));
	await prisma.registration.createMany({ data: Array.from({ length: count }, () => ({ userId: user.id, eventId: event.id, ticketId: ticket.id, email: user.email })) });
};
const makeRetryDue = () => prisma.webhookDelivery.updateMany({ data: { nextRetryAt: new Date(Date.now() - 1000) } });

void test("records a successful delivery and clears earlier failures", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("x".repeat(1500)));
	await createWebhook(`https://${ENDPOINT_HOST}:${endpoint.port}/`, {
		authHeaderName: "X-Sitcontix-Token",
		authHeaderValue: "example-secret",
		consecutiveFailurePeriods: 2,
		lastFailureAt: new Date()
	});

	assert.equal(await dispatchWebhook(event.id, "registration_cancelled", notification), true);

	assert.equal(endpoint.requests.length, 1);
	assert.equal(endpoint.requests[0]?.headers["x-sitcontix-token"], "example-secret");
	assert.deepEqual(JSON.parse(endpoint.requests[0]?.body ?? ""), { notifications: [notification] });
	const delivery = await currentDelivery();
	assert.equal(delivery.status, "success");
	assert.equal(delivery.statusCode, 200);
	assert.equal(delivery.responseBody, `${"x".repeat(1000)}...`);
	assert.equal(delivery.errorMessage, null);
	assert.equal(delivery.nextRetryAt, null);
	const webhook = await currentWebhook();
	assert.equal(webhook.consecutiveFailurePeriods, 0);
	assert.equal(webhook.lastFailureAt, null);
});

void test("records a delivery whatever bytes the endpoint answers with", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const bodies = [
		gzipSync("accepted"), // Compressed although the request asks for plain text
		Buffer.from("\0accepted\0"),
		Buffer.from(`x${"😀".repeat(600)}`) // The cut falls in the middle of a character
	];
	const endpoint = await startEndpoint(t, (request, response) => response.end(bodies[Number(request.url?.slice(1))]));
	await createWebhook("");

	for (const index of bodies.keys()) {
		await prisma.webhookDelivery.deleteMany();
		await prisma.webhookEndpoint.updateMany({ data: { url: `https://${ENDPOINT_HOST}:${endpoint.port}/${index}` } });
		assert.equal(await dispatchWebhook(event.id, "registration_cancelled", notification), true);
		const delivery = await currentDelivery();
		assert.equal(delivery.status, "success");
		assert.equal(delivery.statusCode, 200);
		assert.ok(delivery.responseBody);
		if (index === 1) assert.equal(delivery.responseBody, "accepted");
	}
});

void test("records a failed delivery whatever reason the endpoint gives", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, request => request.socket.end("HTTP/1.1 500 Not\0 ready\r\nContent-Length: 0\r\n\r\n"));
	await createWebhook(`https://${ENDPOINT_HOST}:${endpoint.port}/`);

	assert.equal(await dispatchWebhook(event.id, "registration_cancelled", notification), false);

	const delivery = await currentDelivery();
	assert.equal(delivery.status, "failed");
	assert.equal(delivery.errorMessage, "HTTP 500: Not ready");
});

void test("a redirect is a failed delivery that is retried like any other failure", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const target = await startEndpoint(t, (_request, response) => response.end("target"));
	const endpoint = await startEndpoint(t, (_request, response) => response.writeHead(302, { Location: `https://${ENDPOINT_HOST}:${target.port}/` }).end("moved"));
	await createWebhook(`https://${ENDPOINT_HOST}:${endpoint.port}/`);

	const startedAt = Date.now();
	assert.equal(await dispatchWebhook(event.id, "registration_cancelled", notification), false);

	let delivery = await currentDelivery();
	assert.equal(delivery.status, "failed");
	assert.equal(delivery.statusCode, 302);
	assert.equal(delivery.responseBody, "moved");
	assert.equal(delivery.errorMessage, "端點回應轉址（302），請直接填寫最終網址");
	assert.equal(delivery.retryCount, 0);
	const delay = (delivery.nextRetryAt?.getTime() ?? 0) - startedAt;
	assert.ok(delay >= 5 * MINUTE_MS && delay < 6 * MINUTE_MS, `retry scheduled after ${delay} ms`);
	assert.ok((await currentWebhook()).lastFailureAt);

	for (const retryCount of [1, 2, 3]) {
		await makeRetryDue();
		await processWebhookRetries();
		delivery = await currentDelivery();
		assert.equal(delivery.status, "failed");
		assert.equal(delivery.retryCount, retryCount);
		assert.equal(delivery.nextRetryAt === null, retryCount === 3);
	}
	assert.equal((await getFailedDeliveries(event.id)).total, 1);
	assert.equal(endpoint.requests.length, 4);
	assert.equal(target.connections(), 0);
});

void test("no way of sending connects to a host that resolves to a non-public address", async t => {
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));
	await createWebhook(`https://${ENDPOINT_HOST}:${endpoint.port}/`);

	assert.equal(await dispatchWebhook(event.id, "registration_cancelled", notification), false);
	let delivery = await currentDelivery();
	assert.equal(delivery.status, "failed");
	assert.equal(delivery.statusCode, null);
	assert.equal(delivery.responseBody, null);
	assert.equal(delivery.errorMessage, NOT_PUBLIC_MESSAGE);

	await makeRetryDue();
	await processWebhookRetries();
	assert.equal(await retryFailedDelivery(delivery.id, event.id), false);
	delivery = await currentDelivery();
	assert.equal(delivery.retryCount, 1);
	assert.equal(delivery.errorMessage, NOT_PUBLIC_MESSAGE);

	const ticket = await prisma.ticket.create({ data: { eventId: event.id, name: { "zh-Hant": "一般票" }, price: 0, quantity: 10 } });
	const user = await createTestUser();
	t.after(() => prisma.user.delete({ where: { id: user.id } }));
	await prisma.registration.create({ data: { userId: user.id, eventId: event.id, ticketId: ticket.id, email: user.email } });
	assert.deepEqual(await resendConfirmedRegistrations(event.id), { sent: 0, failed: 1, total: 1, nextCursor: null });

	assert.equal(endpoint.connections(), 0);
});

void test("resends confirmed registrations to a public endpoint", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));
	await createWebhook(`https://${ENDPOINT_HOST}:${endpoint.port}/`);
	await createRegistrations(t, 11);

	const first = await resendConfirmedRegistrations(event.id);
	assert.deepEqual({ ...first, nextCursor: null }, { sent: 10, failed: 0, total: 11, nextCursor: null });
	assert.ok(first.nextCursor);
	assert.deepEqual(await resendConfirmedRegistrations(event.id, first.nextCursor), { sent: 1, failed: 0, total: 11, nextCursor: null });
	assert.equal(endpoint.requests.length, 11);
});

void test("resending gives up on a registration after 15 seconds, sooner than a notification sent while registering", { timeout: 10_000 }, async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const decode = t.mock.method(TextDecoder.prototype, "decode");
	const held = new Map<number, ServerResponse>();
	const endpoint = await startEndpoint(t, (request, response) => {
		// The test decides when to answer three of the requests. One answer stops in the middle of the headers and one in the middle of the body.
		const count = endpoint.requests.length;
		if (count === 2 || count === 8 || count === 12) held.set(count, response);
		else if (count === 4) request.socket.write("HTTP/1.1 200");
		else if (count === 6) response.write("partial");
		else response.end("ok");
	});
	await createWebhook(`https://${ENDPOINT_HOST}:${endpoint.port}/`);
	await createRegistrations(t, 11);
	await prisma.$disconnect(); // Idle connections hold timers of the real clock, which the mocked one cannot clear
	t.mock.timers.enable({ apis: ["setTimeout"] });

	const sentSoFar = async (count: number) => (await prisma.webhookDelivery.count({ where: { status: "success" } })) === count;
	let settled = false;
	const resent = resendConfirmedRegistrations(event.id).finally(() => (settled = true));
	await waitFor(() => decode.mock.calls.some(call => call.result === "partial"));
	// Recorded before the clock moves, because Prisma uses the same timers to limit its transactions
	await waitFor(() => sentSoFar(6));
	await waitFor(() => endpoint.requests.length === 10);
	t.mock.timers.tick(14_999);
	held.get(8)?.end("ok"); // Just in time
	await waitFor(() => sentSoFar(7));
	assert.equal(settled, false);
	t.mock.timers.tick(1);

	const first = await resent;
	assert.deepEqual({ ...first, nextCursor: null }, { sent: 8, failed: 2, total: 11, nextCursor: null });
	assert.equal(await prisma.webhookDelivery.count({ where: { status: "failed", errorMessage: "Request timeout" } }), 2);
	assert.ok(first.nextCursor);
	assert.deepEqual(await resendConfirmedRegistrations(event.id, first.nextCursor), { sent: 1, failed: 0, total: 11, nextCursor: null });

	const dispatched = dispatchWebhook(event.id, "registration_cancelled", notification);
	await waitFor(() => held.has(12));
	t.mock.timers.tick(29_999);
	held.get(12)?.end("ok");
	assert.equal(await dispatched, true);
});

void test("an endpoint that is not allowed counts towards disabling the webhook", async t => {
	resolveHost(t, "127.0.0.1");
	await createWebhook(`https://${ENDPOINT_HOST}/`, { consecutiveFailurePeriods: 2, lastFailureAt: new Date(Date.now() - 21 * MINUTE_MS) });

	await dispatchWebhook(event.id, "registration_cancelled", notification);

	const webhook = await currentWebhook();
	assert.equal(webhook.isActive, false);
	assert.equal(webhook.consecutiveFailurePeriods, 3);
});

void test("webhook settings", async t => {
	const app = await buildTestApp(webhooksRoutes);
	const admin = await createTestUser({ role: "admin" });
	t.after(async () => {
		await app.close();
		await prisma.user.delete({ where: { id: admin.id } });
	});
	const headers = await signInAs(admin.id);
	const send = (method: "GET" | "POST" | "PUT", payload?: object) => app.inject({ method, url: `/events/${event.id}/webhook`, headers, payload });

	await t.test("rejects a non-public IP address when creating or updating", async () => {
		for (const url of ["https://10.0.0.1/hook", "https://2130706433/", "https://[::1]/"]) {
			const response = await send("POST", { url, eventTypes: EVENT_TYPES });
			assert.equal(response.statusCode, 422, url);
			assert.equal(response.json().error.message, LITERAL_NOT_PUBLIC_MESSAGE);
		}
		assert.equal(await prisma.webhookEndpoint.count({ where: { eventId: event.id } }), 0);

		await createWebhook("https://hooks.example.com/");
		assert.equal((await send("PUT", { url: "https://10.0.0.1/hook" })).statusCode, 422);
		assert.equal((await currentWebhook()).url, "https://hooks.example.com/");
	});

	await t.test("accepts a domain name and a public IP address", async () => {
		assert.equal((await send("POST", { url: "https://hooks.example.com/", eventTypes: EVENT_TYPES })).statusCode, 201);
		assert.equal((await send("PUT", { url: "https://8.8.8.8/hook" })).statusCode, 200);
		assert.equal((await currentWebhook()).url, "https://8.8.8.8/hook");
	});

	await t.test("still shows and toggles a webhook saved earlier with any address", async () => {
		await createWebhook("https://10.0.0.1/hook");
		const shown = await send("GET");
		assert.equal(shown.statusCode, 200);
		assert.equal(shown.json().data.url, "https://10.0.0.1/hook");
		assert.equal((await send("PUT", { isActive: false })).statusCode, 200);
		assert.equal((await currentWebhook()).isActive, false);
	});

	await t.test("reports a test request that is not allowed in the test result", async () => {
		const response = await app.inject({ method: "POST", url: `/events/${event.id}/webhook/test`, headers, payload: { url: "https://10.0.0.1/hook" } });
		assert.equal(response.statusCode, 200);
		assert.deepEqual(response.json().data, { success: false, errorMessage: LITERAL_NOT_PUBLIC_MESSAGE });
	});
});
