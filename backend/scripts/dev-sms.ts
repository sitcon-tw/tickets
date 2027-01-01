#!/usr/bin/env node
/**
 * Stand-in for the KOT SMS API: prints every message in the terminal instead of sending it.
 * The backend uses it when SMS_PROVIDER=kot and KOT_SMS_API_BASE points here (see dev-env.ts).
 *
 * Usage: pnpm --filter backend dev:sms
 */

import "dotenv/config";

import { createServer } from "http";
import { json } from "stream/consumers";
import { z } from "zod/v4";
import { assertNotProduction, isLocalHost, runCommand } from "./dev-guard";

const MessageSchema = z.object({ phone: z.string(), text: z.string() });

runCommand(async () => {
	assertNotProduction();
	const base = process.env.KOT_SMS_API_BASE ?? "";
	const url = URL.canParse(base) ? new URL(base) : null;
	if (!url || !isLocalHost(url.hostname) || !url.port) {
		throw new Error("KOT_SMS_API_BASE must be a local URL with a port, e.g. http://127.0.0.1:63791. Run `pnpm --filter backend dev:env` to create a local backend/.env.");
	}

	const server = createServer(async (request, response) => {
		const message = MessageSchema.safeParse(await json(request).catch(() => null));
		response.setHeader("Content-Type", "application/json");
		if (request.method !== "POST" || request.url !== "/send" || !message.success) {
			response.writeHead(400).end(JSON.stringify({ message: "Expected POST /send with { phone, text }" }));
			return;
		}
		const { phone, text } = message.data;
		console.log(`\n${new Date().toLocaleTimeString()}  ${phone}  code: ${text.match(/\d{6}/)?.[0] ?? "-"}\n${text}`);
		response.end(JSON.stringify({ id: `local-${Date.now()}`, message: "OK" }));
	});
	server.on("error", error => {
		console.error(error.message);
		process.exit(1);
	});
	server.listen(Number(url.port), "127.0.0.1", () => console.log(`Waiting for text messages on ${url.origin} (Ctrl+C to stop)`));
});
