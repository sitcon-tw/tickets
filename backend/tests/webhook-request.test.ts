import prisma from "#config/database";
import { testWebhookEndpoint } from "#utils/webhook";
import { failureReason, postToEndpoint } from "#utils/webhook-request";
import assert from "node:assert/strict";
import dns from "node:dns";
import net from "node:net";
import { pipeline, Readable } from "node:stream";
import { after, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { ENDPOINT_HOST, resolveHost, startEndpoint, treatLoopbackAsPublic } from "./helpers/webhook-endpoint";

after(() => prisma.$disconnect());

const CONNECT_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const NOT_PUBLIC_MESSAGE = "端點的主機名稱無法解析到公開的 IP 位址，請確認網址";
const LITERAL_NOT_PUBLIC_MESSAGE = "Webhook 網址不可使用非公開的 IP 位址";
const CONNECTION_FAILED_MESSAGE = "無法連線到端點，請確認網址、TLS 憑證與服務狀態";

const connect = Reflect.get(net.Socket.prototype, "connect");

const waitFor = async (condition: () => boolean) => {
	while (!condition()) await setImmediate();
};

void test("sends the payload and the configured auth header, and reports the response", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("已收到"));

	const result = await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/hooks/sitcontix?source=test`, "X-Sitcontix-Token", "example-secret");

	assert.deepEqual(result, { success: true, statusCode: 200, responseBody: "已收到", errorMessage: undefined });
	const [request] = endpoint.requests;
	assert.ok(request);
	assert.equal(request.method, "POST");
	assert.equal(request.path, "/hooks/sitcontix?source=test");
	assert.equal(request.headers.host, `${ENDPOINT_HOST}:${endpoint.port}`);
	assert.equal(request.headers["content-type"], "application/json");
	assert.equal(request.headers["user-agent"], "SITCONTIX-Webhook/1.0");
	assert.equal(request.headers["x-sitcontix-token"], "example-secret");
	const { notifications } = JSON.parse(request.body) as { notifications: { type: string }[] };
	assert.deepEqual(
		notifications.map(notification => notification.type),
		["registration_confirmed", "registration_cancelled"]
	);
});

void test("keeps the headers the connection decides when a custom header has the same name", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));
	const url = `https://${ENDPOINT_HOST}:${endpoint.port}/`;

	for (const name of ["Host", "hOST", "Content-Length", "Transfer-Encoding", "Connection", "Keep-Alive", "Upgrade", "Expect", "TE", "Trailer"]) {
		assert.equal((await testWebhookEndpoint(url, name, "1")).success, true, name);
		const request = endpoint.requests.at(-1);
		assert.ok(request);
		assert.equal(request.headers.host, `${ENDPOINT_HOST}:${endpoint.port}`, name);
		assert.equal(request.headers["content-length"], String(Buffer.byteLength(request.body)), name);
		assert.equal(request.headers.connection, "close", name);
		for (const absent of ["transfer-encoding", "keep-alive", "upgrade", "expect", "te", "trailer"]) assert.equal(request.headers[absent], undefined, `${name}: ${absent}`);
	}
	assert.equal(endpoint.requests.length, 10);
});

void test("verifies the certificate against the host in the URL, whatever the custom header is", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));

	for (const name of ["Host", "host"]) {
		assert.deepEqual(await testWebhookEndpoint(`https://other.example.com:${endpoint.port}/`, name, ENDPOINT_HOST), { success: false, errorMessage: CONNECTION_FAILED_MESSAGE });
	}
	assert.equal(endpoint.requests.length, 0);
});

void test("works when Node asks for a single address instead of all of them", async t => {
	const previous = net.getDefaultAutoSelectFamily();
	net.setDefaultAutoSelectFamily(false);
	t.after(() => net.setDefaultAutoSelectFamily(previous));
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));

	assert.equal((await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`)).success, true);
});

void test("reports any status other than 200 as a failure", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.writeHead(503, "Service Unavailable").end("maintenance"));

	assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`), {
		success: false,
		statusCode: 503,
		responseBody: "maintenance",
		errorMessage: "HTTP 503: Service Unavailable"
	});
});

for (const status of [301, 302, 303, 307, 308]) {
	void test(`does not follow a ${status} redirect`, async t => {
		treatLoopbackAsPublic(t);
		resolveHost(t, "127.0.0.1");
		const target = await startEndpoint(t, (_request, response) => response.end("target"));
		const endpoint = await startEndpoint(t, (_request, response) => response.writeHead(status, { Location: `https://${ENDPOINT_HOST}:${target.port}/` }).end());

		assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`, "X-Sitcontix-Token", "example-secret"), {
			success: false,
			statusCode: status,
			responseBody: "",
			errorMessage: `端點回應轉址（${status}），請直接填寫最終網址`
		});
		assert.equal(endpoint.requests.length, 1);
		assert.equal(target.connections(), 0);
	});
}

void test("does not connect when the host resolves to a non-public address", async t => {
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));

	assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`), { success: false, errorMessage: NOT_PUBLIC_MESSAGE });
	assert.equal(endpoint.connections(), 0);
});

void test("does not connect when the host resolves to a non-public address and Node asks for a single one", async t => {
	const previous = net.getDefaultAutoSelectFamily();
	net.setDefaultAutoSelectFamily(false);
	t.after(() => net.setDefaultAutoSelectFamily(previous));
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));

	assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`), { success: false, errorMessage: NOT_PUBLIC_MESSAGE });
	assert.equal(endpoint.connections(), 0);
});

void test("only connects to the public ones of several addresses", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.2", "10.0.0.1", "::1", "127.0.0.1");
	const connected: string[] = [];
	t.mock.method(net.Socket.prototype, "connect", function (this: net.Socket, ...args: Parameters<typeof connect>) {
		this.on("connectionAttempt", (ip: string) => connected.push(ip));
		return Reflect.apply(connect, this, args);
	});
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));

	assert.equal((await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`)).success, true);
	assert.deepEqual(connected, ["127.0.0.1"]);
});

void test("sends nothing when the connected address turns out not to be public", async t => {
	// The name resolves to a public address, but the connection ends up at the local endpoint
	resolveHost(t, "8.8.8.8");
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));
	t.mock.method(net.Socket.prototype, "connect", function (this: net.Socket, _options: net.SocketConnectOpts, onConnect: () => void) {
		return Reflect.apply(connect, this, [{ port: endpoint.port, host: "127.0.0.1" }, onConnect]);
	});

	assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`, "X-Sitcontix-Token", "example-secret"), { success: false, errorMessage: NOT_PUBLIC_MESSAGE });
	assert.equal(endpoint.connections(), 1);
	assert.equal(endpoint.requests.length, 0);
});

void test("does not connect to a non-public IP address written in the URL", async t => {
	const endpoint = await startEndpoint(t, (_request, response) => response.end("ok"));

	for (const host of ["127.0.0.1", "2130706433", "0x7f.1", "127.0.0.1.", "[::1]", "[::ffff:127.0.0.1]"]) {
		assert.deepEqual(await testWebhookEndpoint(`https://${host}:${endpoint.port}/`), { success: false, errorMessage: LITERAL_NOT_PUBLIC_MESSAGE }, host);
	}
	assert.equal(endpoint.connections(), 0);
});

void test("does not use the proxy of the process", async t => {
	// NODE_USE_ENV_PROXY only takes effect at startup; setGlobalProxyFromEnv is the runtime equivalent
	let proxied = 0;
	const proxy = net.createServer(socket => {
		proxied++;
		socket.destroy();
	});
	await new Promise<void>(resolve => proxy.listen(0, "127.0.0.1", resolve));
	t.after(() => proxy.close());
	const restore = (await import("node:http")).setGlobalProxyFromEnv({ HTTPS_PROXY: `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}` });
	t.after(restore);
	resolveHost(t, "127.0.0.1");

	assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}/`), { success: false, errorMessage: NOT_PUBLIC_MESSAGE });
	assert.equal(proxied, 0);
});

void test("describes connection problems without network details", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const endpoint = await startEndpoint(t, (_request, response) => response.destroy());

	// The certificate does not cover this name
	assert.deepEqual(await testWebhookEndpoint(`https://other.example.com:${endpoint.port}/`), { success: false, errorMessage: CONNECTION_FAILED_MESSAGE });
	assert.equal(endpoint.requests.length, 0);
	// The endpoint closes the connection instead of answering
	assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`), { success: false, errorMessage: CONNECTION_FAILED_MESSAGE });
	assert.equal(endpoint.requests.length, 1);
});

void test("fails right away when the connection is closed before a response", { timeout: 10_000 }, async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	// Node closes the connection without reporting an error when it is offered another protocol instead of a response
	const endpoint = await startEndpoint(t, request => request.socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: example\r\n\r\n"));

	assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`), { success: false, errorMessage: CONNECTION_FAILED_MESSAGE });
	assert.equal(endpoint.requests.length, 1);
});

void test("logs why every address failed", async t => {
	treatLoopbackAsPublic(t, "127.0.0.1", "127.0.0.2");
	resolveHost(t, "127.0.0.2", "127.0.0.1");
	const server = net.createServer();
	await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as net.AddressInfo;
	await new Promise(resolve => server.close(resolve));

	const error: unknown = await postToEndpoint(`https://${ENDPOINT_HOST}:${port}/`, "{}", {}).catch((reason: unknown) => reason);

	// Two attempts make Node throw an error without a message of its own
	assert.ok(error instanceof AggregateError);
	assert.equal(error.message, "");
	assert.match(failureReason(error), new RegExp(`127\\.0\\.0\\.2:${port}; connect ECONNREFUSED 127\\.0\\.0\\.1:${port}$`));
});

void test("gives up after 10 seconds when no connection can be made", { timeout: 10_000 }, async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	// Accepts the TCP connection but never starts TLS
	const sockets: net.Socket[] = [];
	const silent = net.createServer(socket => sockets.push(socket));
	await new Promise<void>(resolve => silent.listen(0, "127.0.0.1", resolve));
	t.after(() => {
		for (const socket of sockets) socket.destroy();
		silent.close();
	});
	t.mock.timers.enable({ apis: ["setTimeout"] });

	let settled = false;
	const result = testWebhookEndpoint(`https://${ENDPOINT_HOST}:${(silent.address() as net.AddressInfo).port}/`).finally(() => (settled = true));
	await waitFor(() => sockets.length === 1);
	t.mock.timers.tick(CONNECT_TIMEOUT_MS - 1);
	await setImmediate();
	assert.equal(settled, false);
	t.mock.timers.tick(1);

	assert.deepEqual(await result, { success: false, errorMessage: CONNECTION_FAILED_MESSAGE });
});

void test("gives up after 10 seconds when the host name is not resolved", { timeout: 10_000 }, async t => {
	const lookup = t.mock.method(dns, "lookup", () => {});
	t.mock.timers.enable({ apis: ["setTimeout"] });

	const result = testWebhookEndpoint(`https://${ENDPOINT_HOST}/`);
	await waitFor(() => lookup.mock.callCount() === 1);
	t.mock.timers.tick(CONNECT_TIMEOUT_MS);

	assert.deepEqual(await result, { success: false, errorMessage: CONNECTION_FAILED_MESSAGE });
});

void test("gives up when the endpoint does not answer in time", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const endpoint = await startEndpoint(t, () => {});

	let settled = false;
	const result = testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`).finally(() => (settled = true));
	await waitFor(() => endpoint.requests.length === 1);
	t.mock.timers.tick(REQUEST_TIMEOUT_MS - 1);
	await setImmediate();
	assert.equal(settled, false);
	t.mock.timers.tick(1);

	assert.deepEqual(await result, { success: false, errorMessage: "Request timeout" });
});

void test("keeps the answer of an endpoint that does not finish its body in time", { timeout: 10_000 }, async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const decode = t.mock.method(TextDecoder.prototype, "decode");
	const endpoint = await startEndpoint(t, (_request, response) => response.write("partial"));

	const result = testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`);
	await waitFor(() => decode.mock.callCount() > 0);
	t.mock.timers.tick(REQUEST_TIMEOUT_MS);

	assert.deepEqual(await result, { success: true, statusCode: 200, responseBody: "partial", errorMessage: undefined });
});

void test("truncates long response bodies", async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	const body = "測試".repeat(1000);
	const endpoint = await startEndpoint(t, (request, response) => response.end(body.slice(0, Number(request.url?.slice(1)))));
	const receive = async (length: number) => (await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/${length}`)).responseBody;

	assert.equal(await receive(1000), body.slice(0, 1000));
	assert.equal(await receive(1001), `${body.slice(0, 1000)}...`);
	assert.equal(await receive(2000), `${body.slice(0, 1000)}...`);
});

void test("stops reading a response body once there is enough to record", { timeout: 10_000 }, async t => {
	treatLoopbackAsPublic(t);
	resolveHost(t, "127.0.0.1");
	// Never ends; destroyed by pipeline when the client disconnects
	const body = new Readable({ read: () => void body.push("x".repeat(1024)) });
	const endpoint = await startEndpoint(t, (_request, response) => pipeline(body, response, () => {}));

	assert.deepEqual(await testWebhookEndpoint(`https://${ENDPOINT_HOST}:${endpoint.port}/`), {
		success: true,
		statusCode: 200,
		responseBody: `${"x".repeat(1000)}...`,
		errorMessage: undefined
	});
	await waitFor(() => body.destroyed);
});
