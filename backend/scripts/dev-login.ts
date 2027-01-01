#!/usr/bin/env node
/**
 * Prints a login link for an account without sending an email. The link goes through the same
 * /api/auth/magic-link/verify route as the ones users receive, works once and expires like them.
 *
 * Usage: pnpm --filter backend dev:login <email>
 */

import "dotenv/config";

import prisma from "#config/database";
import { MAGIC_LINK_EXPIRY_SECONDS } from "#lib/magic-link-quota";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { magicLink } from "better-auth/plugins";
import { z } from "zod/v4";
import { assertLocalDatabase, runCommand } from "./dev-guard";

runCommand(async () => {
	const url = assertLocalDatabase();
	const email = z.email().safeParse(process.argv[2]);
	if (!email.success) throw new Error("Usage: pnpm --filter backend dev:login <email>, e.g. admin@example.com");

	// Better Auth stores the token itself, so its storage format is not repeated here
	let token = "";
	const auth = betterAuth({
		database: prismaAdapter(prisma, { provider: "postgresql" }),
		baseURL: process.env.BACKEND_URI || "http://localhost:3000",
		secret: process.env.BETTER_AUTH_SECRET,
		plugins: [
			magicLink({
				expiresIn: MAGIC_LINK_EXPIRY_SECONDS,
				sendMagicLink: data => {
					token = data.token;
				}
			})
		]
	});
	await auth.api.signInMagicLink({ body: { email: email.data.toLowerCase() }, headers: new Headers() });

	const user = await prisma.user.findUnique({ where: { email: email.data.toLowerCase() }, select: { id: true } });
	await prisma.$disconnect();

	console.log(`Login link for ${email.data} in database ${url.pathname.slice(1)} (works once, expires in ${MAGIC_LINK_EXPIRY_SECONDS / 60} minutes):`);
	if (!user) console.log("There is no account with this email yet; opening the link creates one.");
	console.log(`\n${process.env.FRONTEND_URI || "http://localhost:4322"}/api/auth/magic-link/verify?token=${token}&locale=zh-Hant\n`);
});
