/** Shared checks for the development-only commands (seed, dev:db, dev:login, dev:sms). */

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** libpq-style query parameters that make a client connect to another host than the one in the URL. */
const HOST_PARAMS = ["host", "hostaddr"];

export function assertNotProduction(env: NodeJS.ProcessEnv = process.env): void {
	if (env.NODE_ENV === "production") {
		throw new Error("Refusing to run: this command is for local development and NODE_ENV is production.");
	}
}

export function isLocalHost(hostname: string): boolean {
	return LOCAL_HOSTS.includes(hostname.toLowerCase());
}

/**
 * Stops a development-only command before it connects to anything but a database on this machine.
 * Returns the checked POSTGRES_URI.
 */
export function assertLocalDatabase(env: NodeJS.ProcessEnv = process.env): URL {
	assertNotProduction(env);

	const uri = env.POSTGRES_URI;
	if (!uri) throw new Error("POSTGRES_URI is not set. Run `pnpm --filter backend dev:env` to create a local backend/.env.");

	// PostgreSQL clients repair malformed URLs in their own ways, so anything unusual is refused instead of guessed at.
	// This also covers libpq's multi-host form (host1:5432,host2:5432), which is not a valid URL.
	const url = !/\s/.test(uri) && URL.canParse(uri) ? new URL(uri) : null;
	if (!url || !["postgresql:", "postgres:"].includes(url.protocol)) {
		throw new Error("Refusing to run: POSTGRES_URI must be a single-host postgresql:// URL.");
	}
	if (!isLocalHost(url.hostname)) {
		throw new Error(`Refusing to run: POSTGRES_URI points at "${url.hostname}", but this command only runs against ${LOCAL_HOSTS.join(", ")}.`);
	}
	const hostParam = [...url.searchParams.keys()].find(key => HOST_PARAMS.includes(key.toLowerCase()));
	if (hostParam) {
		throw new Error(`Refusing to run: remove the "${hostParam}" parameter from POSTGRES_URI, it can redirect the connection to another host.`);
	}
	return url;
}

/** Runs a command's main function and turns any error into a one-line message and exit code 1. */
export function runCommand(main: () => Promise<void>): void {
	main().catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
