import { execFileSync } from "child_process";
import dns from "dns";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import type { IncomingHttpHeaders, RequestListener } from "http";
import https from "https";
import { BlockList, isIP, type AddressInfo } from "net";
import type { TestContext } from "node:test";
import { tmpdir } from "os";
import { join } from "path";
import tls from "tls";

/** Name covered by the test certificate. It does not exist in DNS; use `resolveHost` to give it addresses. */
export const ENDPOINT_HOST = "endpoint.example.com";

/** A self-signed certificate made for this run and trusted by this process only. */
function createCertificate(): { key: string; cert: string } {
	const dir = mkdtempSync(join(tmpdir(), "webhook-endpoint-"));
	try {
		const [config, keyFile, certFile] = ["openssl.cnf", "key.pem", "cert.pem"].map(name => join(dir, name)) as [string, string, string];
		writeFileSync(config, `[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=${ENDPOINT_HOST}\n[ext]\nsubjectAltName=DNS:${ENDPOINT_HOST},IP:127.0.0.1\n`);
		execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", config, "-keyout", keyFile, "-out", certFile], { stdio: "pipe" });
		return { key: readFileSync(keyFile, "utf8"), cert: readFileSync(certFile, "utf8") };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const certificate = createCertificate();
tls.setDefaultCACertificates([...tls.getCACertificates("default"), certificate.cert]);

export interface ReceivedRequest {
	method: string | undefined;
	path: string | undefined;
	headers: IncomingHttpHeaders;
	body: string;
}

export interface WebhookTestServer {
	port: number;
	requests: ReceivedRequest[];
	/** Number of TCP connections accepted so far */
	connections: () => number;
}

/** An HTTPS endpoint on 127.0.0.1 that records what it receives and is closed when the test ends. */
export async function startEndpoint(t: TestContext, respond: RequestListener): Promise<WebhookTestServer> {
	const requests: ReceivedRequest[] = [];
	let connections = 0;

	const server = https.createServer(certificate, (request, response) => {
		let body = "";
		request.setEncoding("utf8");
		request.on("data", (chunk: string) => (body += chunk));
		request.on("end", () => {
			requests.push({ method: request.method, path: request.url, headers: request.headers, body });
			respond(request, response);
		});
	});
	server.on("connection", () => connections++);
	await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});

	return { port: (server.address() as AddressInfo).port, requests, connections: () => connections };
}

/** Make DNS lookups of any domain name answer with the given addresses. */
export function resolveHost(t: TestContext, ...addresses: string[]): void {
	const records = addresses.map(address => ({ address, family: isIP(address) }));
	const lookup = dns.lookup;
	t.mock.method(dns, "lookup", (hostname: string, options: dns.LookupOptions, callback: (error: Error | null, address: string | dns.LookupAddress[], family?: number) => void) => {
		if (isIP(hostname)) return lookup(hostname, options, callback);
		process.nextTick(() => (options.all ? callback(null, records) : callback(null, records[0]?.address ?? "", records[0]?.family)));
	});
}

/**
 * Lets a test reach its own endpoint on a loopback address.
 * The application has no setting for this on purpose, so it is done by replacing a Node.js built-in inside the test process. Every other address is still checked.
 */
export function treatLoopbackAsPublic(t: TestContext, ...addresses: string[]): void {
	const allowed = addresses.length > 0 ? addresses : ["127.0.0.1"];
	const check = Reflect.get(BlockList.prototype, "check");
	t.mock.method(BlockList.prototype, "check", function (this: BlockList, address: string, type?: "ipv4" | "ipv6") {
		return !allowed.includes(address) && check.call(this, address, type);
	});
}
