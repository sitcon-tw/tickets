import prisma from "#config/database";
import type { Role, User } from "#prisma/generated/prisma/client";
import adminRolesRoutes from "#routes/admin/roles";
import adminUsersRoutes from "#routes/admin/users";
import { UserUpdateBodySchema } from "#schemas";
import type { Permission, UserRole } from "@sitcontix/types";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { FastifyInstance } from "fastify";
import { buildTestApp, createTestUser, signInAs } from "./helpers/app";

const EVENT_A = "event-a";
const EVENT_B = "event-b";

let app: FastifyInstance;

before(async () => {
	app = await buildTestApp(async fastify => {
		await fastify.register(adminUsersRoutes);
		await fastify.register(adminRolesRoutes);
	});
});

after(async () => {
	await app.close();
	await prisma.$disconnect();
});

interface RoleOptions {
	permissions: Permission[];
	allEvents?: boolean;
}

interface AccountOptions extends Partial<RoleOptions> {
	role?: UserRole;
	eventIds?: string[];
	isActive?: boolean;
}

const createRole = ({ permissions, allEvents = false }: RoleOptions): Promise<Role> =>
	prisma.role.create({ data: { name: `Test role ${randomUUID()}`, permissions: JSON.stringify(permissions), allEvents } });

/** An account with the given built-in role, or with a new custom role when `permissions` is set. */
async function createAccount({ role, permissions, allEvents, eventIds, isActive = true }: AccountOptions = {}): Promise<User> {
	const customRole = permissions && (await createRole({ permissions, allEvents }));
	return createTestUser({
		role: customRole ? "custom" : (role ?? "viewer"),
		roleId: customRole?.id ?? null,
		permissions: eventIds ? JSON.stringify(eventIds) : null,
		isActive
	});
}

const USER_MANAGER: AccountOptions = { permissions: ["users:view", "users:update"] };
const ALL_EVENTS_MANAGER: AccountOptions = { permissions: ["users:view", "users:update", "registrations:view"], allEvents: true };
const EVENT_A_MANAGER: AccountOptions = { permissions: ["users:view", "users:update", "registrations:view"], eventIds: [EVENT_A] };

async function request(actor: User, method: "PUT" | "POST" | "DELETE", url: string, payload?: object) {
	const response = await app.inject({ method, url, headers: await signInAs(actor.id), ...(payload && { payload }) });
	return { status: response.statusCode, body: response.json() };
}

const updateUser = (actor: User, target: User, payload: object) => request(actor, "PUT", `/users/${target.id}`, payload);

const readUser = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

/** The edit is refused with a message the admin page can show, and nothing about the account changes. */
async function assertRefused(actor: User, target: User, payload: object, message?: string) {
	const { status, body } = await updateUser(actor, target, payload);
	assert.equal(status, 403);
	assert.equal(body.error.code, "PERMISSION_DENIED");
	if (message) assert.equal(body.error.message, message);
	assert.deepEqual(await readUser(target.id), target);
}

const TARGET_EXCEEDS = "這位使用者的權限超出你的權限範圍，無法修改";
const ADMIN_ONLY = "只有管理員可以修改管理員帳號或指派管理員角色";
const EMAIL_ADMIN_ONLY = "只有管理員可以修改電子郵件";
const ROLE_EXCEEDS = "無法指派超出自己權限範圍的角色";
const EVENTS_EXCEED = "無法指派自己無權管理的活動";

// ---------------------------------------------------------------------------
// The user being edited has more access than the editor
// ---------------------------------------------------------------------------

const widerAccounts: { title: string; actor: AccountOptions; target: AccountOptions; message: string }[] = [
	{ title: "an admin", actor: USER_MANAGER, target: { role: "admin" }, message: ADMIN_ONLY },
	{ title: "an event admin", actor: USER_MANAGER, target: { role: "eventAdmin", eventIds: [EVENT_A] }, message: TARGET_EXCEEDS },
	{ title: "a custom role with more permissions", actor: USER_MANAGER, target: { permissions: ["users:view", "users:update", "settings:update"] }, message: TARGET_EXCEEDS },
	{
		title: "a custom role with more permissions, for an editor of every event",
		actor: ALL_EVENTS_MANAGER,
		target: { permissions: ["registrations:view", "registrations:export"], eventIds: [EVENT_A] },
		message: TARGET_EXCEEDS
	},
	{ title: "the same permissions on every event", actor: EVENT_A_MANAGER, target: { permissions: ["registrations:view"], allEvents: true }, message: TARGET_EXCEEDS },
	{ title: "the same permissions on more events", actor: EVENT_A_MANAGER, target: { permissions: ["registrations:view"], eventIds: [EVENT_A, EVENT_B] }, message: TARGET_EXCEEDS },
	{ title: "a disabled account whose role has more permissions", actor: USER_MANAGER, target: { permissions: ["settings:update"], isActive: false }, message: TARGET_EXCEEDS }
];

for (const { title, actor: actorOptions, target: targetOptions, message } of widerAccounts) {
	void test(`no field of a user with wider access can be edited: ${title}`, async () => {
		const actor = await createAccount(actorOptions);
		const target = await createAccount(targetOptions);
		const assignableRole = await createRole({ permissions: ["users:view"] });

		const edits: Record<string, object> = {
			name: { name: "New Name" },
			email: { email: `${randomUUID()}@example.com` },
			role: { role: "viewer" },
			roleId: { role: "custom", roleId: assignableRole.id },
			permissions: { permissions: [] },
			isActive: { isActive: !target.isActive },
			"nothing at all": {},
			"what the admin page sends": { role: target.role, roleId: target.roleId, isActive: target.isActive, permissions: [] }
		};
		for (const edit of Object.values(edits)) await assertRefused(actor, target, edit, message);
	});
}

void test("an edit is checked against the access the user has at the moment it is written", async () => {
	const actor = await createAccount(USER_MANAGER);
	const target = await createAccount();

	let update: ReturnType<typeof updateUser> | undefined;
	const promoted = await prisma.$transaction(async tx => {
		const user = await tx.user.update({ where: { id: target.id }, data: { role: "eventAdmin", permissions: JSON.stringify([EVENT_A]) } });
		update = updateUser(actor, target, { role: "viewer", name: "New Name" });
		// Only commit the promotion once the edit is waiting for it
		const deadline = Date.now() + 3000;
		for (let waiting = false; !waiting; await sleep(20)) {
			assert.ok(Date.now() < deadline, "the edit did not wait for the other change");
			const [row] = await prisma.$queryRaw<{ waiting: boolean }[]>`SELECT count(*) > 0 AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
			waiting = row.waiting;
		}
		return user;
	});

	const { status, body } = await update!;
	assert.equal(status, 403);
	assert.equal(body.error.message, TARGET_EXCEEDS);
	assert.deepEqual(await readUser(target.id), promoted);
});

// ---------------------------------------------------------------------------
// The user being edited has the same access as the editor, or less
// ---------------------------------------------------------------------------

const editableAccounts: { title: string; actor: AccountOptions; target: AccountOptions }[] = [
	{ title: "a viewer", actor: USER_MANAGER, target: {} },
	{ title: "a viewer with events left from an earlier role", actor: USER_MANAGER, target: { eventIds: [EVENT_B] } },
	{ title: "a disabled viewer", actor: USER_MANAGER, target: { isActive: false } },
	{ title: "the same permissions", actor: USER_MANAGER, target: USER_MANAGER },
	{ title: "fewer permissions", actor: USER_MANAGER, target: { permissions: ["users:view"] } },
	{ title: "the same permissions on the same event", actor: EVENT_A_MANAGER, target: EVENT_A_MANAGER },
	{ title: "the same permissions on one event, for an editor of every event", actor: ALL_EVENTS_MANAGER, target: EVENT_A_MANAGER },
	{ title: "the same permissions on every event, for an editor of every event", actor: ALL_EVENTS_MANAGER, target: ALL_EVENTS_MANAGER }
];

for (const { title, actor: actorOptions, target: targetOptions } of editableAccounts) {
	void test(`a user with the same access or less can be edited: ${title}`, async () => {
		const actor = await createAccount(actorOptions);
		const target = await createAccount(targetOptions);

		const renamed = await updateUser(actor, target, { name: "New Name" });
		assert.equal(renamed.status, 200);
		assert.equal(renamed.body.data.name, "New Name");

		const toggled = await updateUser(actor, target, { isActive: !target.isActive });
		assert.equal(toggled.status, 200);

		const role = await createRole({ permissions: ["users:view"] });
		const assigned = await updateUser(actor, target, { role: "custom", roleId: role.id, permissions: [] });
		assert.equal(assigned.status, 200);

		const { updatedAt: _updatedAt, ...saved } = await readUser(target.id);
		const { updatedAt: _previous, ...original } = target;
		assert.deepEqual(saved, { ...original, name: "New Name", isActive: !target.isActive, role: "custom", roleId: role.id, permissions: "[]" });
	});
}

void test("a user whose custom role is not set counts as having no access", async () => {
	const actor = await createAccount(USER_MANAGER);
	const target = await createTestUser({ role: "custom", roleId: null, permissions: JSON.stringify([EVENT_B]) });
	assert.equal((await updateUser(actor, target, { name: "New Name" })).status, 200);
});

void test("users can edit their own name but not their own role, status or sign-in email", async () => {
	const actor = await createAccount(EVENT_A_MANAGER);
	assert.equal((await updateUser(actor, actor, { name: "New Name" })).status, 200);

	const self = await readUser(actor.id);
	assert.equal(self.name, "New Name");
	await assertRefused(self, self, { role: "viewer" }, "無法變更自己的角色或停用自己的帳號");
	await assertRefused(self, self, { isActive: false }, "無法變更自己的角色或停用自己的帳號");
	await assertRefused(self, self, { email: `${randomUUID()}@example.com` }, EMAIL_ADMIN_ONLY);
	await assertRefused(self, self, { permissions: [EVENT_A, EVENT_B] }, EVENTS_EXCEED);
});

// ---------------------------------------------------------------------------
// The access a user ends up with
// ---------------------------------------------------------------------------

void test("the access a user ends up with must be within the editor's own", async () => {
	const actor = await createAccount(EVENT_A_MANAGER);
	const viewer = await createAccount();
	const allEventsRole = await createRole({ permissions: ["registrations:view"], allEvents: true });
	const exportRole = await createRole({ permissions: ["registrations:export"] });

	await assertRefused(actor, viewer, { role: "admin" }, ADMIN_ONLY);
	await assertRefused(actor, viewer, { role: "eventAdmin" }, ROLE_EXCEEDS);
	await assertRefused(actor, viewer, { role: "custom", roleId: allEventsRole.id }, ROLE_EXCEEDS);
	await assertRefused(actor, viewer, { role: "custom", roleId: exportRole.id }, ROLE_EXCEEDS);
	await assertRefused(actor, viewer, { permissions: [EVENT_B] }, EVENTS_EXCEED);
});

void test("assigning a role also checks the events already stored on the account", async () => {
	const actor = await createAccount(EVENT_A_MANAGER);
	const role = await createRole({ permissions: ["registrations:view"] });
	const assignRole = { role: "custom", roleId: role.id };

	await assertRefused(actor, await createAccount({ eventIds: [EVENT_A, EVENT_B] }), assignRole, EVENTS_EXCEED);
	// Same when the account already is "custom" without a role
	await assertRefused(actor, await createTestUser({ role: "custom", permissions: JSON.stringify([EVENT_B]) }), { roleId: role.id }, EVENTS_EXCEED);

	const ownEvent = await createAccount({ eventIds: [EVENT_A] });
	assert.equal((await updateUser(actor, ownEvent, assignRole)).status, 200);
	assert.equal((await readUser(ownEvent.id)).permissions, JSON.stringify([EVENT_A]));

	const replaced = await createAccount({ eventIds: [EVENT_B] });
	assert.equal((await updateUser(actor, replaced, { ...assignRole, permissions: [EVENT_A] })).status, 200);
	assert.equal((await readUser(replaced.id)).permissions, JSON.stringify([EVENT_A]));

	const allEventsActor = await createAccount(ALL_EVENTS_MANAGER);
	const anyEvent = await createAccount({ eventIds: [EVENT_A, EVENT_B] });
	assert.equal((await updateUser(allEventsActor, anyEvent, assignRole)).status, 200);
});

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

void test("only admins can change a user's email", async () => {
	const actor = await createAccount(USER_MANAGER);
	const target = await createAccount();
	const other = await createAccount();

	await assertRefused(actor, target, { email: `${randomUUID()}@example.com` }, EMAIL_ADMIN_ONLY);
	await assertRefused(actor, target, { email: `${randomUUID()}@example.com`, name: "New Name" }, EMAIL_ADMIN_ONLY);
	// The answer is the same whether or not the address is taken
	await assertRefused(actor, target, { email: other.email }, EMAIL_ADMIN_ONLY);
});

void test("sending the current email back is not a change", async () => {
	const actor = await createAccount(USER_MANAGER);
	const target = await createAccount();

	assert.equal((await updateUser(actor, target, { email: target.email, name: "First" })).status, 200);
	assert.equal((await updateUser(actor, target, { email: target.email.toUpperCase(), name: "Second" })).status, 200);

	const saved = await readUser(target.id);
	assert.equal(saved.name, "Second");
	assert.equal(saved.email, target.email);

	// Addresses with surrounding spaces never reach the comparison
	assert.equal(UserUpdateBodySchema.safeParse({ email: ` ${target.email} ` }).success, false);
});

void test("fields that are not part of the form are ignored", async () => {
	const actor = await createAccount(USER_MANAGER);
	const target = await createAccount();
	const response = await updateUser(actor, target, { id: randomUUID(), emailVerified: false, phoneNumber: "+886900000000", phoneVerified: true, image: "https://example.com/a.png" });
	assert.equal(response.status, 200);

	const { updatedAt: _updatedAt, ...saved } = await readUser(target.id);
	const { updatedAt: _previous, ...original } = target;
	assert.deepEqual(saved, original);
});

// ---------------------------------------------------------------------------
// Admins
// ---------------------------------------------------------------------------

void test("admins can edit anyone, including their email", async () => {
	const admin = await createAccount({ role: "admin" });
	const targets = [{}, { role: "admin" }, { role: "eventAdmin", eventIds: [EVENT_A] }, { ...ALL_EVENTS_MANAGER, isActive: false }] satisfies AccountOptions[];

	for (const options of targets) {
		const target = await createAccount(options);
		const email = `${randomUUID()}@example.com`;
		assert.equal((await updateUser(admin, target, { name: "New Name", email })).status, 200);
		assert.equal((await updateUser(admin, target, { role: "eventAdmin", permissions: [EVENT_A, EVENT_B] })).status, 200);
		assert.equal((await updateUser(admin, target, { isActive: !target.isActive })).status, 200);

		const saved = await readUser(target.id);
		assert.deepEqual(
			{ name: saved.name, email: saved.email, role: saved.role, roleId: saved.roleId, permissions: saved.permissions, isActive: saved.isActive },
			{ name: "New Name", email, role: "eventAdmin", roleId: null, permissions: JSON.stringify([EVENT_A, EVENT_B]), isActive: !target.isActive }
		);
	}
});

void test("admins still get the usual validation errors", async () => {
	const admin = await createAccount({ role: "admin" });
	const target = await createAccount();
	const other = await createAccount();

	assert.equal((await updateUser(admin, target, { email: other.email })).status, 409);
	assert.equal((await updateUser(admin, target, { role: "custom" })).status, 422);
	assert.equal((await updateUser(admin, target, { role: "custom", roleId: "missing" })).status, 422);
	assert.equal((await request(admin, "PUT", `/users/${randomUUID()}`, { name: "New Name" })).status, 404);
	assert.deepEqual(await readUser(target.id), target);
});

void test("admins cannot lock themselves out", async () => {
	const admin = await createAccount({ role: "admin" });
	await assertRefused(admin, admin, { role: "viewer" }, "無法變更自己的角色或停用自己的帳號");
	await assertRefused(admin, admin, { isActive: false }, "無法變更自己的角色或停用自己的帳號");
	assert.equal((await updateUser(admin, admin, { role: "admin", roleId: null, isActive: true, name: "New Name" })).status, 200);
});

void test("users without the permission to edit users are refused", async () => {
	const actor = await createAccount({ permissions: ["users:view"] });
	await assertRefused(actor, await createAccount(), { name: "New Name" });
});

// ---------------------------------------------------------------------------
// Roles, which use the same access comparison
// ---------------------------------------------------------------------------

void test("roles can only be managed within the editor's own access", async () => {
	const actor = await createAccount({ permissions: ["roles:view", "roles:manage", "registrations:view"], eventIds: [EVENT_A] });
	const body = (permissions: Permission[], allEvents = false) => ({ name: `Test role ${randomUUID()}`, permissions, allEvents });

	assert.equal((await request(actor, "POST", "/roles", body(["registrations:view"]))).status, 201);
	for (const payload of [body(["registrations:export"]), body(["registrations:view"], true)]) {
		const { status, body: response } = await request(actor, "POST", "/roles", payload);
		assert.equal(status, 403);
		assert.equal(response.error.message, "無法建立超出自己權限範圍的角色");
	}

	const narrow = await createRole({ permissions: ["registrations:view"] });
	assert.equal((await request(actor, "PUT", `/roles/${narrow.id}`, { permissions: [] })).status, 200);
	assert.equal((await request(actor, "PUT", `/roles/${narrow.id}`, { permissions: ["registrations:export"] })).status, 403);
	assert.equal((await request(actor, "PUT", `/roles/${narrow.id}`, { allEvents: true })).status, 403);

	for (const wide of [await createRole({ permissions: ["registrations:export"] }), await createRole({ permissions: [], allEvents: true })]) {
		assert.equal((await request(actor, "PUT", `/roles/${wide.id}`, { permissions: [], allEvents: false })).status, 403);
		assert.equal((await request(actor, "DELETE", `/roles/${wide.id}`)).status, 403);
		assert.deepEqual(await prisma.role.findUnique({ where: { id: wide.id } }), wide);
	}
	assert.equal((await request(actor, "DELETE", `/roles/${narrow.id}`)).status, 200);

	const admin = await createAccount({ role: "admin" });
	const created = await request(admin, "POST", "/roles", body(["registrations:export", "settings:update"], true));
	assert.equal(created.status, 201);
	assert.equal((await request(admin, "DELETE", `/roles/${created.body.data.id}`)).status, 200);
});
