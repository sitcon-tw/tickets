#!/usr/bin/env node
/**
 * One-off: record the migration history on a database that was built with `prisma db push`.
 *
 * Production ran without NODE_ENV=production, so db-init used `db push` and `_prisma_migrations`
 * was never filled. Before switching it to `prisma migrate deploy`, every migration whose changes
 * the database already has must be marked as applied, or deploy fails (P3005) or re-runs them.
 *
 * What it does:
 *   1. Diffs the database (POSTGRES_URI) against prisma/schema.prisma.
 *      - No diff: the database already has everything, so all migrations get marked as applied.
 *      - Diff only touching `checkInToken`: the database is one step behind, so everything except
 *        20261201000000_add_registration_check_in_token gets marked; `migrate deploy` then runs
 *        that one, including its backfill that keeps issued QR codes / OPass tokens valid.
 *      - Anything else: stops without writing, since the database is not in a known state.
 *   2. With --apply, runs `prisma migrate resolve --applied` for each of those migrations.
 *
 * Usage (from backend/, POSTGRES_URI pointing at the target database):
 *   tsx scripts/db-baseline.ts           # dry run: shows the diff and what would be marked
 *   tsx scripts/db-baseline.ts --apply   # writes to _prisma_migrations
 */

import { execFile } from "child_process";
import { readdirSync, statSync } from "fs";
import { join } from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const MIGRATIONS_DIR = "prisma/migrations";
const PENDING_MIGRATION = "20261201000000_add_registration_check_in_token";
const PENDING_MARKER = "checkInToken";
/** PostgreSQL stores this default with explicit casts ('-'::text), so the diff lists it even when the column is up to date. */
const ALWAYS_LISTED = 'ALTER TABLE "registration" ALTER COLUMN "checkInToken" SET DEFAULT ';

const apply = process.argv.includes("--apply");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

async function prisma(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
	try {
		const { stdout, stderr } = await execFileAsync(npx, ["prisma", ...args], { env: process.env, shell: process.platform === "win32" });
		return { code: 0, stdout, stderr };
	} catch (error) {
		const err = error as { code?: number; stdout?: string; stderr?: string };
		return { code: typeof err.code === "number" ? err.code : 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
	}
}

function listMigrations(): string[] {
	return readdirSync(MIGRATIONS_DIR)
		.filter(name => statSync(join(MIGRATIONS_DIR, name)).isDirectory())
		.sort();
}

/** SQL statements in a `migrate diff --script` output, without comments and blank lines. */
function sqlLines(script: string): string[] {
	return script
		.split("\n")
		.map(line => line.trim())
		.filter(line => line && !line.startsWith("--"));
}

async function main(): Promise<void> {
	if (!process.env.POSTGRES_URI) {
		console.error("POSTGRES_URI is not set.");
		process.exit(1);
	}

	const migrations = listMigrations();
	if (!migrations.includes(PENDING_MIGRATION)) {
		console.error(`Expected migration ${PENDING_MIGRATION} in ${MIGRATIONS_DIR}.`);
		process.exit(1);
	}

	console.log("Current migration status:\n");
	const status = await prisma(["migrate", "status"]);
	console.log(status.stdout || status.stderr);

	const diff = await prisma(["migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--script"]);
	if (diff.code !== 0) {
		console.error("migrate diff failed:\n", diff.stderr || diff.stdout);
		process.exit(1);
	}

	const statements = sqlLines(diff.stdout).filter(line => !line.startsWith(ALWAYS_LISTED));
	let toMark: string[];

	if (statements.length === 0) {
		console.log("The database already matches prisma/schema.prisma: marking every migration as applied.");
		console.log(
			`If it got ${PENDING_MARKER} from \`db push --accept-data-loss\` rather than from ${PENDING_MIGRATION}/migration.sql, existing tokens were replaced and issued QR codes no longer match.\n`
		);
		toMark = migrations;
	} else if (statements.every(line => line.includes(PENDING_MARKER))) {
		console.log(`The database is missing only the ${PENDING_MARKER} change:\n`);
		console.log(statements.map(line => `  ${line}`).join("\n"));
		console.log(`\nMarking everything before ${PENDING_MIGRATION}; \`migrate deploy\` will run that one.\n`);
		toMark = migrations.filter(name => name < PENDING_MIGRATION);
	} else {
		console.error("The database differs from prisma/schema.prisma in more than the pending migration. Nothing was written.\n");
		console.error(diff.stdout);
		process.exit(1);
	}

	console.log(`${apply ? "Marking" : "Would mark"} as applied:`);
	for (const name of toMark) console.log(`  ${name}`);

	if (!apply) {
		console.log("\nDry run. Re-run with --apply to write to _prisma_migrations.");
		return;
	}

	console.log();
	for (const name of toMark) {
		const result = await prisma(["migrate", "resolve", "--applied", name]);
		const output = `${result.stdout}\n${result.stderr}`;
		if (result.code === 0) {
			console.log(`✔ ${name}`);
		} else if (output.includes("P3008")) {
			console.log(`- ${name} (already recorded)`);
		} else {
			console.error(`✘ ${name}\n${output}`);
			process.exit(1);
		}
	}

	console.log("\nDone. Check with `npx prisma migrate status`, then deploy with NODE_ENV=production.");
}

main().catch(error => {
	console.error(error);
	process.exit(1);
});
