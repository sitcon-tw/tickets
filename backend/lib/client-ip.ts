import { normalizeIP } from "@fastify/rate-limit";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyRequest } from "fastify";
import { isIP } from "net";

/** Passes the client IP to Better Auth, which gets a web `Request` without a connection. Only authRequestHeaders() sets it. */
export const CLIENT_IP_HEADER = "x-sitcontix-client-ip";

/**
 * The IP address a request comes from, in one canonical form per address.
 * Cloudflare sets CF-Connecting-IP on all traffic from outside. Requests without a valid one, like those the frontend
 * server makes itself, are identified by the address they connect from.
 */
export function getClientIP(request: FastifyRequest): string {
	const header = request.headers["cf-connecting-ip"];
	const ip = typeof header === "string" && isIP(header) ? header : (request.socket.remoteAddress ?? "");
	return normalizeIP(ip, 128);
}

/** The request's headers for a Better Auth `Request`, with the client IP added. */
export function authRequestHeaders(request: FastifyRequest): Headers {
	const headers = fromNodeHeaders(request.headers);
	headers.set(CLIENT_IP_HEADER, getClientIP(request));
	return headers;
}
