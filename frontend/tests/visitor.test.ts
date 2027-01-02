import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { loadVisitor } from "../lib/api/visitor";
import { readStoredReferral } from "../lib/utils/referral-link";
import { openBrowser, visit } from "./browser";
import { sessionOf } from "./session";

const EVENT_ID = "event-id";
const EVENT = "sitcon-demo";
/** What the backend answers; a number is the status of a failure */
let answers: Record<string, unknown> = {};
/** Who the referral links belonged to when the registrations were requested */
let claimedBy: string | undefined;

function backend(input: string): Promise<Response> {
	if (input.endsWith("/registrations")) claimedBy = readStoredReferral(EVENT).userId;
	const answer = answers[input.split("/").slice(-1)[0]];
	const [status, body] = typeof answer === "number" ? [answer, { success: false, error: { code: "ERROR", message: "failed" } }] : [200, answer];
	return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

const ok = (data: unknown) => ({ success: true, message: "", data });

beforeEach(() => {
	openBrowser();
	claimedBy = undefined;
	visit("/zh-Hant/sitcon-demo?ref=ALICE1");
	answers = { "get-session": sessionOf("alice"), registrations: ok([]), status: ok({ phoneVerified: true }) };
	mock.method(globalThis, "fetch", backend);
	mock.method(console, "error", () => {});
});
afterEach(() => mock.restoreAll());

void test("someone without a registration has no ticket", async () => {
	assert.deepEqual(await loadVisitor(EVENT, EVENT_ID), { status: "member", hasTicket: false, hold: null, phoneVerified: true });
});

void test("when the registrations can't be loaded, nobody knows whether they have a ticket", async () => {
	answers.registrations = 500;
	const visitor = await loadVisitor(EVENT, EVENT_ID);
	assert.ok(visitor.status === "member");
	assert.equal(visitor.hasTicket, null);
});

void test("the referral link belongs to who is signed in before anything else is loaded", async () => {
	await loadVisitor(EVENT, EVENT_ID);
	assert.equal(claimedBy, "alice");
});

void test("a failed look at the phone verification says nothing about the ticket", async () => {
	answers.status = 500;
	const visitor = await loadVisitor(EVENT, EVENT_ID);
	assert.ok(visitor.status === "member");
	assert.equal(visitor.hasTicket, false);
});

void test("a session that ends while the page loads leads to the login page without the code of who was signed in", async () => {
	localStorage.setItem("referral:v1:sitcon-demo", JSON.stringify({ links: [{ code: "ALICE1", openedAt: 1 }], userId: "alice", usedAt: 2 }));
	sessionStorage.setItem("referral:v1:sitcon-demo:ALICE1", "1");
	answers.registrations = 401;
	await loadVisitor(EVENT, EVENT_ID);
	assert.equal(new URL(window.location.href).searchParams.get("returnUrl"), "/zh-Hant/sitcon-demo");
});
