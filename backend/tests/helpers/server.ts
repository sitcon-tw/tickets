import { spawn } from "child_process";
import { once } from "events";
import { createServer, type AddressInfo } from "net";
import path from "path";
import { assertTestDatabase } from "./app";

export const FRONTEND_URI = "http://localhost:4322";

/** The value that passes the Turnstile check on the server started below */
export const TURNSTILE_TOKEN = "test-turnstile-token";

async function getFreePort(): Promise<number> {
	const server = createServer().listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	server.close();
	await once(server, "close");
	return port;
}

/**
 * Runs app.ts in its own process with production settings, because importing it starts the server.
 * It only gets the variables listed here, so it cannot send emails or reach other services.
 */
export async function startServer(env: Record<string, string>): Promise<{ url: string; stop: () => Promise<void> }> {
	assertTestDatabase();
	const url = `http://127.0.0.1:${await getFreePort()}`;
	const child = spawn(process.execPath, ["--import", "tsx", "app.ts"], {
		cwd: path.resolve(import.meta.dirname, "../.."),
		stdio: ["ignore", "pipe", "pipe"],
		env: {
			PATH: process.env.PATH,
			NODE_PATH: process.env.NODE_PATH, // set by pnpm, which Prisma Client needs to find its runtime
			NODE_ENV: "production",
			PORT: new URL(url).port,
			BACKEND_URI: url,
			FRONTEND_URI,
			POSTGRES_URI: process.env.POSTGRES_URI,
			BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
			TURNSTILE_BYPASS_SECRET: TURNSTILE_TOKEN,
			REDIS_DISABLED: "true",
			OTEL_SDK_DISABLED: "true",
			...env
		}
	});
	let output = "";
	for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => (output = (output + String(chunk)).slice(-5000)));

	const stop = async () => {
		if (child.exitCode !== null || child.signalCode !== null) return;
		child.kill("SIGKILL");
		await once(child, "exit");
	};

	for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
		if (child.exitCode !== null) throw new Error(`The server stopped while starting:\n${output}`);
		try {
			await fetch(`${url}/health`);
			return { url, stop };
		} catch {
			await new Promise(resolve => setTimeout(resolve, 200));
		}
	}
	await stop();
	throw new Error(`The server did not start within 30 seconds:\n${output}`);
}
