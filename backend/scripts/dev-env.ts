#!/usr/bin/env node
/**
 * Creates backend/.env and frontend/.env.local for local development. Files that already exist are left alone.
 * Every value is fake or a published test value, and matches compose.dev.yaml and docs/local-development.md.
 *
 * Usage: pnpm --filter backend dev:env
 */

import { existsSync, writeFileSync } from "fs";
import path from "path";
import { assertNotProduction, runCommand } from "./dev-guard";

const ROOT = path.resolve(import.meta.dirname, "../..");

const FILES = {
	"backend/.env": `NODE_ENV=development
PORT=3000
BACKEND_URI=http://localhost:3000
FRONTEND_URI=http://localhost:4322

POSTGRES_URI=postgresql://sitcontix:sitcontix@127.0.0.1:54320/sitcontix_dev
REDIS_URI=redis://127.0.0.1:63790

BETTER_AUTH_SECRET=local-development-only-do-not-use-anywhere-else

# The site key in frontend/.env.local is Cloudflare's public test key, whose widget always returns this token.
# With it as the bypass value, the login and phone verification pages work without a Cloudflare account.
TURNSTILE_BYPASS_SECRET=XXXX.DUMMY.TOKEN.XXXX

# Text messages go to \`pnpm --filter backend dev:sms\`, which prints them in the terminal.
SMS_PROVIDER=kot
KOT_SMS_TOKEN=local-development
KOT_SMS_API_BASE=http://127.0.0.1:63791

OTEL_SDK_DISABLED=true
`,
	"frontend/.env.local": `BACKEND_URI=http://localhost:3000
FRONTEND_URI=http://localhost:4322
NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
`
};

runCommand(async () => {
	assertNotProduction();
	for (const [name, content] of Object.entries(FILES)) {
		const file = path.join(ROOT, name);
		if (existsSync(file)) {
			console.log(`- ${name} already exists, left unchanged`);
			continue;
		}
		writeFileSync(file, content, { flag: "wx" });
		console.log(`✔ ${name} created`);
	}
});
