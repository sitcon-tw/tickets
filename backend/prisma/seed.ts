/**
 * Fills an empty local database with the demo data in seed-data.ts.
 * Usually run through `pnpm --filter backend dev:db <name>`, which also creates the database.
 *
 * Usage (from backend/): prisma db seed [-- --sale-open]
 */

import "dotenv/config";

import prisma from "#config/database";
import { parseArgs } from "util";
import { assertLocalDatabase, runCommand } from "../scripts/dev-guard";
import { DEMO_EVENT_SLUG, seedDemoData } from "./seed-data";

runCommand(async () => {
	assertLocalDatabase();
	const { values } = parseArgs({ options: { "sale-open": { type: "boolean" } } });

	if (await prisma.event.findUnique({ where: { slug: DEMO_EVENT_SLUG }, select: { id: true } })) {
		throw new Error("This database already has the demo data. Run `pnpm --filter backend dev:db <name>` to rebuild it.");
	}
	await seedDemoData(prisma, { saleOpen: values["sale-open"] });
	await prisma.$disconnect();
});
