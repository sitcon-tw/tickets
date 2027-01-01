import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { assertLocalDatabase } from "../scripts/dev-guard";
import { assertTestDatabase } from "./helpers/app";

const check = (POSTGRES_URI: string | undefined, NODE_ENV = "development") => assertLocalDatabase({ POSTGRES_URI, NODE_ENV });

void test("accepts a database on this machine", () => {
	for (const host of ["localhost", "127.0.0.1", "[::1]", "LOCALHOST"]) {
		assert.equal(check(`postgresql://user:secret@${host}:5432/sitcontix?schema=public`).pathname, "/sitcontix", host);
	}
});

void test("refuses to run in production, even with a local database", () => {
	assert.throws(() => check("postgresql://user:secret@127.0.0.1:5432/sitcontix", "production"), /NODE_ENV is production/);
});

void test("refuses a database on another host", () => {
	for (const host of ["db.example.com", "10.0.0.5", "localhost.example.com", "127.0.0.1.example.com", "localhost@db.example.com", "%6cocalhost"]) {
		assert.throws(() => check(`postgresql://user:secret@${host}:5432/sitcontix`), /Refusing to run/, host);
	}
});

void test("refuses connection strings that can lead to another host", () => {
	for (const uri of [
		"postgresql://user:secret@localhost:5432,db.example.com:5432/sitcontix",
		"postgresql://user:secret@localhost,db.example.com/sitcontix",
		"postgresql://user:secret@localhost:5432/sitcontix?host=db.example.com",
		"postgresql://user:secret@localhost:5432/sitcontix?schema=public&HOST=db.example.com",
		"postgresql://user:secret@localhost:5432/sitcontix?hostaddr=203.0.113.1",
		"postgresql:///sitcontix",
		"host=localhost dbname=sitcontix",
		"/var/run/postgresql sitcontix",
		" postgresql://localhost/sitcontix",
		"mysql://localhost/sitcontix"
	]) {
		assert.throws(() => check(uri), /Refusing to run/, uri);
	}

	// The tests themselves have the same limit
	assert.doesNotThrow(() => assertTestDatabase("postgresql://user:secret@localhost:5432/sitcontix_test"));
	for (const query of ["?host=db.example.com", "?schema=public&HOST=db.example.com", "?hostaddr=203.0.113.1"]) {
		assert.throws(() => assertTestDatabase(`postgresql://user:secret@localhost:5432/sitcontix_test${query}`), /Refusing to run/, query);
	}
});

void test("explains what to do when no database is configured", () => {
	assert.throws(() => check(undefined), /POSTGRES_URI is not set/);
});

void test("does not reveal the password in the error", () => {
	assert.throws(
		() => check("postgresql://user:secret@db.example.com:5432/sitcontix"),
		(error: Error) => !error.message.includes("secret")
	);
});

// Nothing listens on port 1: a command that tried to connect would fail with a connection error instead
const LOCAL_URI = "postgresql://user:secret@127.0.0.1:1/sitcontix";
const REMOTE_URI = "postgresql://user:secret@db.example.com:5432/sitcontix";

for (const command of [["prisma/seed.ts"], ["scripts/dev-db.ts", "sitcontix_dev"], ["scripts/dev-login.ts", "admin@example.com"]]) {
	const run = (env: NodeJS.ProcessEnv) => spawnSync("tsx", command, { env: { ...process.env, ...env }, encoding: "utf8", shell: process.platform === "win32" });

	void test(`${command[0]} stops before connecting when it is not allowed to run`, () => {
		const production = run({ NODE_ENV: "production", POSTGRES_URI: LOCAL_URI });
		assert.equal(production.status, 1);
		assert.match(production.stderr, /^Refusing to run: .*NODE_ENV is production/m);

		const remote = run({ NODE_ENV: "development", POSTGRES_URI: REMOTE_URI });
		assert.equal(remote.status, 1);
		assert.match(remote.stderr, /^Refusing to run: .*db\.example\.com/m);
	});
}
