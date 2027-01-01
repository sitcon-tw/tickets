import prisma from "#config/database";
import type { User } from "#prisma/generated/prisma/client";
import adminEventsRoutes from "#routes/admin/events";
import type { FastifyError, FastifyInstance } from "fastify";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildTestApp, createTestUser, signInAs } from "./helpers/app";

const START = "2099-03-01T01:00:00.000Z";
const BEFORE_START = "2099-02-01T12:00:00.000Z";

let app: FastifyInstance;
let admin: User;

before(async () => {
	app = await buildTestApp(async fastify => {
		// The response schemas only accept errors in the format that app.ts gives them
		fastify.setErrorHandler<FastifyError>((error, _request, reply) => reply.code(error.statusCode ?? 500).send({ success: false, error: { code: error.code, message: error.message } }));
		await fastify.register(adminEventsRoutes);
	});
	admin = await createTestUser({ role: "admin" });
});

after(async () => {
	await app.close();
	await prisma.$disconnect();
});

async function send(method: "GET" | "POST" | "PUT", url: string, payload?: object) {
	const response = await app.inject({ method, url, payload, headers: await signInAs(admin.id) });
	const { data, error } = response.json();
	return { status: response.statusCode, data, message: error?.message };
}

const create = (data: object = {}) => send("POST", "/events", { name: { "zh-Hant": "測試活動" }, startDate: START, endDate: "2099-03-01T09:00:00.000Z", ...data });
const update = (id: string, data: object) => send("PUT", `/events/${id}`, data);
const stored = async (id: string) => (await prisma.event.findUniqueOrThrow({ where: { id } })).preRegistrationStart?.toISOString() ?? null;

void test("the time is saved and returned when an event is created", async () => {
	const { status, data } = await create({ preRegistrationStart: BEFORE_START });
	assert.deepEqual([status, data.preRegistrationStart, await stored(data.id)], [201, BEFORE_START, BEFORE_START]);

	assert.equal((await send("GET", `/events/${data.id}`)).data.preRegistrationStart, BEFORE_START);
	const listed = (await send("GET", "/events")).data.find((event: { id: string }) => event.id === data.id);
	assert.equal(listed.preRegistrationStart, BEFORE_START);

	for (const empty of [{}, { preRegistrationStart: null }]) assert.equal((await create(empty)).data.preRegistrationStart, null);
});

void test("the time can be set, left alone and cleared", async () => {
	const { id } = (await create()).data;

	const set = await update(id, { preRegistrationStart: BEFORE_START });
	assert.deepEqual([set.status, set.data.preRegistrationStart, await stored(id)], [200, BEFORE_START, BEFORE_START]);

	assert.equal((await update(id, { hideEvent: true })).data.preRegistrationStart, BEFORE_START);
	assert.equal(await stored(id), BEFORE_START);

	const cleared = await update(id, { preRegistrationStart: null });
	assert.deepEqual([cleared.status, cleared.data.preRegistrationStart, await stored(id)], [200, null, null]);
});

void test("the time has to be a date before the event starts", async () => {
	const message = "提前註冊開始時間必須早於活動開始時間";
	const { id } = (await create({ preRegistrationStart: BEFORE_START })).data;

	for (const invalid of ["soon", ""]) {
		assert.equal((await create({ preRegistrationStart: invalid })).status, 400);
		assert.equal((await update(id, { preRegistrationStart: invalid })).status, 400);
	}
	const rejected = [
		await create({ preRegistrationStart: START }),
		await update(id, { preRegistrationStart: START }),
		// Moving the event before its pre-registration is just as wrong
		await update(id, { startDate: BEFORE_START })
	];
	for (const response of rejected) assert.deepEqual([response.status, response.message], [422, message]);
	assert.equal(await stored(id), BEFORE_START);

	assert.equal((await update(id, { startDate: BEFORE_START, preRegistrationStart: "2099-01-31T12:00:00.000Z" })).status, 200);
});
