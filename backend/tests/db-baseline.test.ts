import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { assertTestDatabase } from "./helpers/app";

// The test database is created with `prisma db push`, so it already has the changes of every migration
void test("db-baseline marks every migration on an up-to-date database", () => {
	assertTestDatabase();
	const migrations = readdirSync("prisma/migrations", { withFileTypes: true })
		.filter(entry => entry.isDirectory())
		.map(entry => entry.name)
		.sort();

	const { status, stdout, stderr } = spawnSync("tsx", ["scripts/db-baseline.ts"], { encoding: "utf8", shell: process.platform === "win32" });
	assert.equal(status, 0, stderr);
	const marked = stdout
		.slice(stdout.indexOf("Would mark as applied:"))
		.split("\n")
		.map(line => line.trim())
		.filter(line => migrations.includes(line));
	assert.deepEqual(marked, migrations);
});
