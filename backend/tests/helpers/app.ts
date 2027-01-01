import prisma from "#config/database";
import type { User } from "#prisma/generated/prisma/client";
import { createHmac, randomUUID } from "crypto";
import type { FastifyInstance, FastifyPluginAsync } from "fastify";
import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Tests write to and delete from the database, so they only run against a local one whose name ends in `_test`. */
export function assertTestDatabase(uri = process.env.POSTGRES_URI): void {
	if (!uri) throw new Error("POSTGRES_URI is not set. Point it at a local database whose name ends in _test.");
	const { hostname, pathname, searchParams } = new URL(uri);
	// pg lets these parameters replace the host in front of the path
	const hasOtherHost = [...searchParams.keys()].some(key => ["host", "hostaddr"].includes(key.toLowerCase()));
	if (!LOCAL_HOSTS.includes(hostname) || hasOtherHost || !pathname.endsWith("_test")) {
		throw new Error("Refusing to run: POSTGRES_URI must point at a local database whose name ends in _test.");
	}
}

/** A Fastify instance with the same Zod compilers as app.ts and only the given routes. */
export async function buildTestApp(routes: FastifyPluginAsync): Promise<FastifyInstance> {
	assertTestDatabase();
	const app = Fastify();
	app.setValidatorCompiler(validatorCompiler);
	app.setSerializerCompiler(serializerCompiler);
	await app.register(routes);
	await app.ready();
	return app;
}

export async function createTestUser(data: Partial<Omit<User, "id">> = {}): Promise<User> {
	assertTestDatabase();
	const id = randomUUID();
	const now = new Date();
	return prisma.user.create({
		data: { id, name: "Test User", email: `${id}@example.com`, emailVerified: true, createdAt: now, updatedAt: now, ...data }
	});
}

/** Sign in as a user: stores a session and returns the `cookie` header Better Auth accepts for it. */
export async function signInAs(userId: string): Promise<{ cookie: string }> {
	assertTestDatabase();
	const secret = process.env.BETTER_AUTH_SECRET;
	if (!secret) throw new Error("BETTER_AUTH_SECRET is not set.");
	const token = randomUUID();
	const now = new Date();
	await prisma.session.create({
		data: { id: randomUUID(), token, userId, createdAt: now, updatedAt: now, expiresAt: new Date(now.getTime() + 60 * 60 * 1000) }
	});
	const signature = createHmac("sha256", secret).update(token).digest("base64");
	return { cookie: `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}` };
}
