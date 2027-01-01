#!/usr/bin/env node
/**
 * Creates a local database in the same state as production, filled with the demo data. An existing database with
 * that name is deleted first.
 *
 * The migration history is incomplete: the first migration assumes its tables already exist, so `prisma migrate deploy`
 * cannot build an empty database. Like production, the schema therefore comes from `prisma db push`, and db-baseline.ts
 * records this checkout's migrations as applied. Migrations added by another branch stay pending, so they can be tested
 * with `prisma migrate deploy`.
 *
 * Server, user and password come from POSTGRES_URI; only the database name is replaced.
 *
 * Usage: pnpm --filter backend dev:db <database name> [--sale-open]
 */

import "dotenv/config";

import { PrismaClient } from "#prisma/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { spawnSync } from "child_process";
import { parseArgs } from "util";
import { assertLocalDatabase, runCommand } from "./dev-guard";

const SYSTEM_DATABASES = ["postgres", "template0", "template1"];

function withDatabase(url: URL, name: string): string {
	const copy = new URL(url);
	copy.pathname = `/${name}`;
	return copy.href;
}

async function recreateDatabase(url: URL, name: string): Promise<void> {
	const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: withDatabase(url, "postgres") }) });
	try {
		await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
		await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
	} catch (error) {
		throw new Error(`Could not create the database on ${url.host}. Is PostgreSQL running (docker compose -f compose.dev.yaml up -d --wait)?\n${String(error)}`, { cause: error });
	} finally {
		await admin.$disconnect();
	}
}

/** Runs a command quietly; its output is only shown when it fails. */
function run(command: string, args: string[], env: NodeJS.ProcessEnv): void {
	const result = spawnSync(command, args, { env, encoding: "utf8", shell: process.platform === "win32" });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`\`${command} ${args.join(" ")}\` failed:\n${result.stdout}${result.stderr}`);
}

runCommand(async () => {
	const url = assertLocalDatabase();
	const { values, positionals } = parseArgs({ allowPositionals: true, options: { "sale-open": { type: "boolean" } } });
	const [name] = positionals;
	if (positionals.length !== 1 || !/^[a-z][a-z0-9_]{0,62}$/.test(name) || SYSTEM_DATABASES.includes(name)) {
		throw new Error("Usage: pnpm --filter backend dev:db <database name> [--sale-open]\nThe name may only contain lowercase letters, digits and underscores.");
	}

	const uri = withDatabase(url, name);
	const env = { ...process.env, POSTGRES_URI: uri };

	console.log(`Recreating database ${name} on ${url.host} (existing data in it is deleted)`);
	await recreateDatabase(url, name);

	console.log("Creating the tables from prisma/schema.prisma");
	run("prisma", ["db", "push"], env);

	console.log("Marking this checkout's migrations as applied");
	run("tsx", ["scripts/db-baseline.ts", "--apply"], env);

	console.log("Adding the demo data");
	run("prisma", ["generate"], env);
	run("prisma", ["db", "seed", ...(values["sale-open"] ? ["--", "--sale-open"] : [])], env);

	console.log(`\nDone. General and student tickets are ${values["sale-open"] ? "on sale now" : "not on sale yet (they open in 30 days)"}.\nPOSTGRES_URI=${uri}`);
});
