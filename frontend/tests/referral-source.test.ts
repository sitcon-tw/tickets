import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { authAPI, referralsAPI } from "../lib/api/endpoints";
import { getReferrer, loadFormReferralCode, saveReferralSource } from "../lib/api/referral-source";
import { claimStoredReferral, getPendingReferralCode, readStoredReferral, rememberReferralLink, resolveFormReferralCode, storeTypedReferralCode } from "../lib/utils/referral-link";
import { openBrowser, visit } from "./browser";
import { sessionOf } from "./session";

const EVENT_ID = "event-id";
const OWN_CODE = "MYOWN234";
const NAMES: Record<string, string> = { ALICE1: "Alice", DAVE02: "Dave", NONAME23: "" };

// A link only counts once per page load, and these tests share one, so each has its own event
let eventSlug = "";
let eventCount = 0;

/** The code saved on the account, and the requests that were sent */
let saved: string | null = null;
let requests: string[] = [];
/** Whose session cookie the browser has */
let signedIn = "erin";
/** Status to answer a request with instead, e.g. { "PUT referral-source": 503 } */
let failures: Record<string, number> = {};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (data: unknown) => json(200, { success: true, message: "", data });
const error = (status: number, message: string) => json(status, { success: false, error: { code: "ERROR", message } });

async function backend(input: string, init: RequestInit = {}): Promise<Response> {
	const request = `${init.method} ${input.split("/").pop()}`;
	if (request === "GET get-session") return json(200, sessionOf(signedIn));
	requests.push(request);
	if (failures[request]) return error(failures[request], "failed");

	const { code = "" } = typeof init.body === "string" ? (JSON.parse(init.body) as { code?: string }) : {};
	const source = () => ok({ referralCode: saved, referrerName: saved && NAMES[saved] });
	switch (request) {
		case "GET referral-source":
			return source();
		case "PUT referral-source":
			if (code === OWN_CODE) return error(422, "不能使用自己的推薦碼");
			if (!(code in NAMES)) return error(422, "無效的推薦碼");
			saved = code;
			return source();
		case "POST validate":
			return ok({ isValid: code in NAMES, isOwnCode: false, referrerName: NAMES[code] ?? null });
		default:
			return ok(null);
	}
}

beforeEach(() => {
	openBrowser();
	eventSlug = `event-${++eventCount}`;
	saved = null;
	signedIn = "erin";
	requests = [];
	failures = {};
	mock.timers.enable({ apis: ["Date"], now: 1000 });
	mock.method(globalThis, "fetch", backend);
	mock.method(console, "warn", () => {});
	mock.method(console, "error", () => {});
});
afterEach(() => {
	mock.timers.reset();
	mock.restoreAll();
});

function open(code?: string): void {
	mock.timers.tick(1000);
	visit(`/zh-Hant/${eventSlug}${code ? `?ref=${code}` : ""}`);
	rememberReferralLink(eventSlug);
}

const pendingCode = () => getPendingReferralCode(eventSlug);
const formCode = () => resolveFormReferralCode(readStoredReferral(eventSlug), saved, Date.now());
/** Every page does this as soon as it knows who is signed in */
const claim = () => claimStoredReferral(eventSlug, signedIn);
function save(): Promise<void> {
	claim();
	return saveReferralSource(eventSlug, EVENT_ID);
}
function referrer(isSignedIn: boolean, hasReferralAPI = true) {
	if (isSignedIn) claim();
	return getReferrer(eventSlug, EVENT_ID, { isSignedIn, hasReferralAPI });
}
function loadForm(): Promise<string | undefined> {
	claim();
	return loadFormReferralCode(eventSlug, EVENT_ID);
}

void test("a link is saved on the account once", async () => {
	open("ALICE1");
	await Promise.all([save(), save()]);
	await save();
	assert.equal(saved, "ALICE1");
	assert.equal(pendingCode(), null);
	assert.deepEqual(requests, ["PUT referral-source"]);
});

void test("a code that can't be used is dropped, and the friend's link before it is saved", async () => {
	open("ALICE1");
	open("NOPE2345");
	open(OWN_CODE);
	await save();
	assert.equal(saved, "ALICE1");
	assert.equal(requests.length, 3);
	await save();
	assert.equal(requests.length, 3);
});

void test("the own link doesn't touch what the account already has", async () => {
	saved = "ALICE1";
	open(OWN_CODE);
	await save();
	assert.equal(saved, "ALICE1");
	assert.equal(formCode(), "ALICE1");
});

void test("after any other failure the code is kept for the next time", async () => {
	open("ALICE1");
	for (const status of [401, 404, 500]) {
		failures = { "PUT referral-source": status };
		await save();
		assert.equal(pendingCode(), "ALICE1", `after a ${status}`);
	}
	failures = {};
	await save();
	assert.equal(saved, "ALICE1");
});

void test("a code is not saved for someone else who signs in before it is sent", async () => {
	open("ALICE1");
	claim();
	signedIn = "carol";
	await saveReferralSource(eventSlug, EVENT_ID);
	assert.deepEqual(requests, []);
	assert.equal(pendingCode(), "ALICE1", "it is still there for the first person");

	claim();
	await saveReferralSource(eventSlug, EVENT_ID);
	assert.equal(saved, null);
	assert.equal(pendingCode(), null);
});

void test("a save that failed is not sent again by itself, as someone else may be signed in by then", async () => {
	open("ALICE1");
	failures = { "PUT referral-source": 503 };
	await save();
	assert.deepEqual(requests, ["PUT referral-source"]);
	assert.equal(pendingCode(), "ALICE1");
});

void test("the form gets the code on the account, also when reading it fails once", async () => {
	saved = "ALICE1";
	assert.equal(await loadForm(), "ALICE1");
	saved = null;
	assert.equal(await loadForm(), "");

	saved = "ALICE1";
	failures = { "GET referral-source": 500 };
	const loading = loadForm();
	while (requests.length < 3) await new Promise(resolve => setImmediate(resolve));
	failures = {};
	assert.equal(await loading, "ALICE1");
});

void test("when the account can't be read, the form uses what this browser knows, or else can tell that the code is missing", async () => {
	open("ALICE1");
	await save();
	failures = { "GET referral-source": 404 };
	assert.equal(await loadForm(), "ALICE1", "saved on the account from this browser");

	signedIn = "carol";
	assert.equal(await loadForm(), undefined, "but not by this person");

	mock.timers.tick(1000);
	storeTypedReferralCode(eventSlug, "DAVE02");
	assert.equal(await loadForm(), "DAVE02");
	storeTypedReferralCode(eventSlug, "");
	assert.equal(await loadForm(), "", "the code was removed in the form");
});

void test("the code that this browser remembers is the one the account kept", async () => {
	localStorage.setItem("referralCode", "ALICE1");
	saved = "DAVE02";
	open();
	await save();
	failures = { "GET referral-source": 404 };
	assert.equal(await loadForm(), "DAVE02");
});

void test("a code from before links were dated doesn't replace the one on the account", async () => {
	localStorage.setItem("referralCode", "ALICE1");
	saved = "DAVE02";
	open();
	await save();
	assert.equal(saved, "DAVE02");
	assert.equal(pendingCode(), null);

	openBrowser();
	localStorage.setItem("referralCode", "ALICE1");
	saved = null;
	open();
	await save();
	assert.equal(saved, "ALICE1");
});

void test("the friend who is shown is the one the form will fill in", async () => {
	open();
	assert.equal(await referrer(true), null, "without a link nobody is shown");

	open("ALICE1");
	assert.deepEqual(await referrer(true), { code: "ALICE1", name: "Alice" });

	// This tab still has the link to Alice, but a newer one was opened on another device
	saved = "DAVE02";
	assert.deepEqual(await referrer(true), { code: "DAVE02", name: "Dave" });
	assert.equal(formCode(), "DAVE02");

	mock.timers.tick(1000);
	storeTypedReferralCode(eventSlug, "");
	assert.equal(await referrer(true), null, "the code was removed in the form");
});

void test("the friend is also shown before signing in, and when a link that can't be used came after theirs", async () => {
	open("ALICE1");
	assert.deepEqual(await referrer(false), { code: "ALICE1", name: "Alice" });
	open("NOPE2345");
	assert.deepEqual(await referrer(false), { code: "ALICE1", name: "Alice" });
	assert.equal(pendingCode(), "ALICE1");
	assert.ok(requests.every(request => request === "POST validate"));
});

void test("a friend without a name, or who can't be looked up, has no name", async () => {
	open("NONAME23");
	assert.deepEqual(await referrer(false), { code: "NONAME23", name: null });
	assert.deepEqual(await referrer(true), { code: "NONAME23", name: null });

	openBrowser();
	failures = { "POST validate": 500 };
	eventSlug += "-2";
	open("ALICE1");
	assert.deepEqual(await referrer(false), { code: "ALICE1", name: null });
});

void test("an older backend only looks codes up, and a code it doesn't know is kept", async () => {
	open("NOPE2345");
	assert.equal(await referrer(true, false), null);
	assert.equal(pendingCode(), "NOPE2345");
	assert.deepEqual(requests, ["POST validate"]);
});

void test("a request about referral codes never takes the visitor to another page", async () => {
	open("ALICE1");
	const page = window.location.href;
	for (const status of [401, 403, 423]) {
		failures = { "POST validate": status, "GET referral": status, "GET referral-source": status, "PUT referral-source": status };
		await assert.rejects(referralsAPI.validate({ code: "ALICE1", eventId: EVENT_ID }));
		await assert.rejects(referralsAPI.getMine(EVENT_ID));
		await assert.rejects(referralsAPI.getSource(EVENT_ID));
		await assert.rejects(referralsAPI.updateSource(EVENT_ID, { code: "ALICE1" }));
		assert.equal(window.location.href, page, `after a ${status}`);
	}
});

void test("signing out forgets the codes, unless it fails", async () => {
	open("ALICE1");
	failures = { "POST sign-out": 500 };
	await assert.rejects(authAPI.signOut());
	assert.equal(pendingCode(), "ALICE1");

	failures = {};
	await authAPI.signOut();
	assert.deepEqual(readStoredReferral(eventSlug), {});
});
