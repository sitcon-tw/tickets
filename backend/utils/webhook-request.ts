/**
 * Outbound webhook requests
 * Every webhook request goes through postToEndpoint: it only connects to public IP addresses and never follows redirects.
 */

import { errorMessage } from "#utils/error";
import { isPublicAddress, literalAddress } from "#utils/public-address";
import dns from "dns";
import type { IncomingMessage } from "http";
import https from "https";
import type { LookupFunction } from "net";

const CONNECT_TIMEOUT_MS = 10 * 1000; // DNS lookup, TCP and TLS
const REQUEST_TIMEOUT_MS = 30 * 1000; // The whole request, connecting included
const MAX_RESPONSE_BODY_LENGTH = 1000; // Truncate response body

// Decided by the connection itself, so a custom header cannot replace them
const CONNECTION_HEADERS = ["host", "content-length", "transfer-encoding", "connection", "keep-alive", "upgrade", "expect", "te", "trailer"];

// Shared by "cannot be resolved" and "resolves to another kind of address", so the message does not describe what the name resolves to
const NOT_PUBLIC_MESSAGE = "端點的主機名稱無法解析到公開的 IP 位址，請確認網址";
export const LITERAL_NOT_PUBLIC_MESSAGE = "Webhook 網址不可使用非公開的 IP 位址";

/** A failure whose message can be shown to the person who configured the webhook. `cause` is for the server log only. */
export class WebhookRequestError extends Error {}

/** Why a request failed, for the server log. When several addresses were tried, Node throws one error that has no message of its own. */
export function failureReason(error: unknown): string {
	const cause = error instanceof WebhookRequestError ? (error.cause ?? error) : error;
	const message = errorMessage(cause);
	if (message) return message;
	const { code, errors = [] } = cause as { code?: string; errors?: unknown[] };
	return [code, ...errors.map(errorMessage)].filter(Boolean).join("; ");
}

export interface WebhookResponse {
	statusCode: number;
	statusText: string;
	/** Truncated response body */
	body: string;
}

/**
 * Used by the connection itself, so the addresses checked here are the ones connected to.
 * Node asks for all addresses when it may try several of them, and for a single one otherwise.
 */
const lookupPublicAddress: LookupFunction = (hostname, options, callback) => {
	dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
		const allowed = error ? [] : addresses.filter(({ address }) => isPublicAddress(address));
		const [first] = allowed;
		if (!first) {
			callback(new WebhookRequestError(NOT_PUBLIC_MESSAGE, { cause: error ?? new Error("No public address") }), "");
		} else if (options.all) {
			callback(null, allowed);
		} else {
			callback(null, first.address, first.family);
		}
	});
};

/** The response is stored with the delivery, and PostgreSQL does not accept NUL characters in text */
const withoutNul = (text: string): string => text.replaceAll("\0", "");

/** Collects the body as text and stops as soon as there is enough to truncate. Resolves with what was read once `signal` aborts. */
function readTruncatedBody(response: IncomingMessage, signal: AbortSignal): Promise<string> {
	return new Promise((resolve, reject) => {
		const decoder = new TextDecoder();
		let text = "";

		const finish = () => resolve(text.length > MAX_RESPONSE_BODY_LENGTH ? text.substring(0, MAX_RESPONSE_BODY_LENGTH) + "..." : text);

		response.on("data", (chunk: Buffer) => {
			text += withoutNul(decoder.decode(chunk, { stream: true }));
			if (text.length > MAX_RESPONSE_BODY_LENGTH) finish();
		});
		response.on("end", () => {
			text += decoder.decode();
			finish();
		});
		response.on("error", reject);
		signal.addEventListener("abort", finish);
	});
}

/**
 * POST a JSON body to a webhook endpoint
 * @param timeoutMs limit for the whole request, connecting and reading the response included
 * @throws {WebhookRequestError} when the endpoint is not allowed or did not answer in time; any other error means the connection failed
 */
export async function postToEndpoint(endpoint: string, body: string, headers: Record<string, string>, timeoutMs: number = REQUEST_TIMEOUT_MS): Promise<WebhookResponse> {
	const url = new URL(endpoint);
	if (url.protocol !== "https:") throw new WebhookRequestError("Webhook URL must use HTTPS");
	if (url.username || url.password) throw new WebhookRequestError("Webhook 網址不可包含帳號或密碼，請改用認證標頭");

	// A host that is already an IP address never reaches the lookup function
	const literal = literalAddress(url);
	if (literal && !isPublicAddress(literal)) throw new WebhookRequestError(LITERAL_NOT_PUBLIC_MESSAGE);

	const request = https.request({
		// A connection of its own: never reused, and never sent through a proxy configured for the whole process
		agent: false,
		method: "POST",
		hostname: literal ?? url.hostname,
		port: url.port || 443,
		path: url.pathname + url.search,
		headers: {
			Accept: "*/*",
			"Accept-Encoding": "identity",
			...Object.fromEntries(Object.entries(headers).filter(([name]) => !CONNECTION_HEADERS.includes(name.toLowerCase())))
		},
		lookup: lookupPublicAddress
	});
	const timeout = new AbortController();
	const timeoutId = setTimeout(() => timeout.abort(), timeoutMs);
	const connectTimeoutId = setTimeout(() => request.destroy(new Error("Connection timed out")), CONNECT_TIMEOUT_MS);

	try {
		const response = await new Promise<IncomingMessage>((resolve, reject) => {
			request.on("response", resolve);
			request.on("error", reject);
			request.on("close", () => reject(new Error("Connection closed without a response")));
			timeout.signal.addEventListener("abort", () => reject(new WebhookRequestError("Request timeout")));

			// Headers and body are only sent once the connected address has been confirmed
			request.on("socket", socket => {
				socket.once("secureConnect", () => {
					clearTimeout(connectTimeoutId);
					if (isPublicAddress(socket.remoteAddress ?? "")) request.end(body);
					else reject(new WebhookRequestError(NOT_PUBLIC_MESSAGE, { cause: new Error("Connected to a non-public address") }));
				});
			});
		});

		return {
			statusCode: response.statusCode ?? 0,
			statusText: withoutNul(response.statusMessage ?? ""),
			// The endpoint has already answered at this point, so a slow body only cuts the recorded text short
			body: await readTruncatedBody(response, timeout.signal)
		};
	} finally {
		clearTimeout(timeoutId);
		clearTimeout(connectTimeoutId);
		request.destroy();
	}
}
