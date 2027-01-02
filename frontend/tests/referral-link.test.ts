import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { getLoginHref } from "../lib/utils/login-url";
import {
	buildReferralUrl,
	claimStoredReferral,
	clearAllStoredReferrals,
	clearStoredReferral,
	dropReferralCode,
	getPendingReferralCode,
	normalizeReferralCode,
	readStoredReferral,
	resolveFormReferralCode,
	settleReferralCode,
	storeTypedReferralCode
} from "../lib/utils/referral-link";
import { openBrowser, openTab, visit } from "./browser";

const DAY = 24 * 60 * 60 * 1000;
const EVENT = "sitcon-demo";

beforeEach(() => {
	openBrowser();
	mock.timers.enable({ apis: ["Date"], now: DAY });
});
afterEach(() => mock.timers.reset());

let pageCount = 0;

/** Loads a page in the current tab, a second after whatever happened before. Every page load runs the code afresh. */
async function open(query = "", how?: Parameters<typeof visit>[1], eventSlug = EVENT): Promise<void> {
	mock.timers.tick(1000);
	visit(`/zh-Hant/${eventSlug}${query}`, how);
	const page = (await import(`../lib/utils/referral-link?page=${++pageCount}`)) as typeof import("../lib/utils/referral-link");
	page.rememberReferralLink(eventSlug);
	// The effect of a component can run more than once
	page.rememberReferralLink(eventSlug);
}

function type(code: string): void {
	mock.timers.tick(1000);
	storeTypedReferralCode(EVENT, code);
}

function signIn(userId: string): void {
	mock.timers.tick(1000);
	claimStoredReferral(EVENT, userId);
}

const pendingCode = () => getPendingReferralCode(EVENT);
const formCode = (accountCode: string | null = null) => resolveFormReferralCode(readStoredReferral(EVENT), accountCode, Date.now());

void test("the link that was opened last counts", async () => {
	await open("?ref=ALICE1");
	await open("?ref=DAVE02");
	assert.equal(pendingCode(), "DAVE02");
	await open("?ref=ALICE1");
	assert.equal(pendingCode(), "ALICE1");
});

void test("showing a page again does not replace a newer link", async () => {
	await open("?ref=ALICE1");
	const firstTab = sessionStorage;
	openTab();
	await open("?ref=DAVE02");

	Object.defineProperty(globalThis, "sessionStorage", { value: firstTab, configurable: true });
	await open("?ref=ALICE1", "reload");
	assert.equal(pendingCode(), "DAVE02");
	await open("?ref=ALICE1", "back_forward");
	assert.equal(pendingCode(), "DAVE02");
});

void test("a page that was reloaded before it had finished loading still counts as opened", async () => {
	await open("?ref=ALICE1", "reload");
	assert.equal(pendingCode(), "ALICE1");

	// Also when another link was opened before
	await open("?ref=DAVE02", "reload");
	assert.equal(pendingCode(), "DAVE02");
});

void test("codes are kept per event", async () => {
	await open("?ref=ALICE1");
	assert.equal(getPendingReferralCode("another-event"), null);
});

void test("a code from before codes were kept per event is still used, until this event is done with it", async () => {
	localStorage.setItem("referralCode", "alice1");
	await open();
	assert.equal(pendingCode(), "ALICE1");

	settleReferralCode(EVENT, "ALICE1");
	await open();
	assert.equal(pendingCode(), null);
	assert.equal(localStorage.getItem("referralCode"), "alice1", "it may belong to another event");

	clearStoredReferral(EVENT);
	assert.equal(localStorage.getItem("referralCode"), null);
});

void test("saving a code on the account leaves a newer one alone", async () => {
	await open("?ref=ALICE1");
	await open("?ref=DAVE02");
	settleReferralCode(EVENT, "ALICE1");
	assert.equal(pendingCode(), "DAVE02");

	dropReferralCode(EVENT, "DAVE02");
	assert.equal(pendingCode(), null, "the earlier one is saved already");
});

void test("a link that can't be used, like someone's own, is as good as not opened", async () => {
	await open("?ref=ALICE1");
	type("");
	await open("?ref=MYOWN234");
	assert.equal(pendingCode(), "MYOWN234");

	dropReferralCode(EVENT, "MYOWN234");
	assert.equal(pendingCode(), "ALICE1", "the friend's link is still to be saved");
	assert.equal(formCode(), "", "and the code stays removed from the form");
});

void test("a friend's code survives opening several links that can't be used, also more than once", async () => {
	await open("?ref=ALICE1");
	await open("?ref=NOPE2345");
	await open("?ref=MYOWN234");
	// The login link returns to the page with the same code
	await open("?ref=MYOWN234");

	dropReferralCode(EVENT, "MYOWN234");
	assert.equal(pendingCode(), "NOPE2345");
	dropReferralCode(EVENT, "NOPE2345");
	assert.equal(pendingCode(), "ALICE1");
});

void test("signing out leaves nothing behind for the next person", async () => {
	await open("?ref=ALICE1");
	type("DAVE02");
	await open("?ref=BOB234", "navigate", "another-event");
	localStorage.setItem("referralCode", "ALICE1");
	localStorage.setItem("sitcontix-theme", "dark");

	clearAllStoredReferrals();
	assert.deepEqual(readStoredReferral(EVENT), {});
	assert.deepEqual(readStoredReferral("another-event"), {});
	assert.equal(localStorage.getItem("referralCode"), null);
	assert.equal(localStorage.getItem("sitcontix-theme"), "dark");

	await open("?ref=ALICE1", "reload");
	assert.equal(pendingCode(), null, "a page that is still open doesn't bring the code back");
});

void test("someone who signs in without the last person signing out doesn't get their code", async () => {
	await open("?ref=ALICE1");
	signIn("erin");
	type("DAVE02");
	signIn("erin");
	assert.equal(formCode(), "DAVE02", "it is still there for the same person");

	signIn("carol");
	assert.equal(pendingCode(), null);
	assert.equal(formCode(), "");
	assert.equal(formCode("BOB234"), "BOB234");
});

void test("the link that someone signs in from is theirs, also after another person", async () => {
	await open("?ref=ALICE1");
	signIn("erin");
	type("");
	await open("?ref=DAVE02");
	signIn("carol");
	assert.equal(pendingCode(), "DAVE02");
	assert.equal(formCode(), "DAVE02");
	dropReferralCode(EVENT, "DAVE02");
	assert.equal(pendingCode(), null, "not the one Erin opened");
});

void test("codes are written the way the backend stores them", () => {
	assert.equal(normalizeReferralCode(" alice1 "), "ALICE1");
	assert.equal(normalizeReferralCode("   "), null);
	assert.equal(normalizeReferralCode(null), null);
	assert.equal(normalizeReferralCode("A".repeat(33)), null);
});

void test("unreadable storage is the same as an empty one", () => {
	localStorage.setItem(`referral:v1:${EVENT}`, "{not json");
	assert.deepEqual(readStoredReferral(EVENT), {});
	localStorage.setItem(`referral:v1:${EVENT}`, JSON.stringify({ links: [{ code: 5 }], typed: "ALICE1" }));
	assert.equal(readStoredReferral(EVENT).links, undefined);
	assert.equal(readStoredReferral(EVENT).typed, "ALICE1");
});

void test("a browser without storage shows the page all the same", async () => {
	for (const name of ["localStorage", "sessionStorage"]) {
		Object.defineProperty(globalThis, name, {
			get() {
				throw new DOMException("denied", "SecurityError");
			},
			configurable: true
		});
	}
	mock.method(console, "warn", () => {});
	await open("?ref=ALICE1");
	signIn("erin");
	type("");
	clearStoredReferral(EVENT);
	clearAllStoredReferrals();
	assert.equal(pendingCode(), null);
});

void test("the form starts with the link, then the account", async () => {
	assert.equal(formCode(), "");
	assert.equal(formCode("ALICE1"), "ALICE1");
	await open("?ref=DAVE02");
	assert.equal(formCode("ALICE1"), "DAVE02");
});

void test("the form keeps what the visitor entered, also when they removed the code", async () => {
	await open("?ref=ALICE1");
	type("");
	assert.equal(formCode("ALICE1"), "");
	type("BOB234");
	assert.equal(formCode("ALICE1"), "BOB234");
	// Like the other answers, for a day
	mock.timers.tick(DAY);
	assert.equal(formCode("ALICE1"), "ALICE1");
});

void test("a link opened after that wins, also once it is saved on the account", async () => {
	await open("?ref=DAVE02");
	settleReferralCode(EVENT, "DAVE02");
	type("");
	await open("?ref=DAVE02");
	assert.equal(formCode(), "DAVE02");
	settleReferralCode(EVENT, "DAVE02");
	assert.equal(formCode("DAVE02"), "DAVE02");
});

void test("signing in returns to the same page with the referral code", async () => {
	const returnUrl = () => new URL(getLoginHref(), "http://localhost").searchParams.get("returnUrl");

	await open("?ref=ALICE1");
	assert.equal(returnUrl(), `/zh-Hant/${EVENT}?ref=ALICE1`);
	// The code is not in the URL of the next pages, and the login link may be opened on another device
	visit(`/en/${EVENT}/ticket/general?inv=INVITE`);
	assert.equal(returnUrl(), `/en/${EVENT}/ticket/general?inv=INVITE&ref=ALICE1`);
	visit("/zh-Hant/my-registration");
	assert.equal(returnUrl(), "/zh-Hant/my-registration");

	visit(`/zh-Hant/login/?returnUrl=${encodeURIComponent(`/zh-Hant/${EVENT}?ref=ALICE1`)}&error=token_expired`);
	assert.equal(returnUrl(), `/zh-Hant/${EVENT}?ref=ALICE1`);
	visit("/zh-Hant/login/");
	assert.equal(getLoginHref(), "/login/");
});

void test("the login link leaves out a code that the address bar still shows but is not for the next person", async () => {
	const returnUrl = () => new URL(getLoginHref(), "http://localhost").searchParams.get("returnUrl");

	await open("?ref=ALICE1");
	settleReferralCode(EVENT, "ALICE1");
	visit(`/zh-Hant/${EVENT}?ref=ALICE1`, "reload");
	assert.equal(returnUrl(), `/zh-Hant/${EVENT}`, "after the session has ended");
	clearAllStoredReferrals();
	visit(`/zh-Hant/${EVENT}?inv=INVITE&ref=ALICE1`, "back_forward");
	assert.equal(returnUrl(), `/zh-Hant/${EVENT}?inv=INVITE`, "after signing out");

	// A tab that has not dealt with the link yet keeps it
	openTab();
	visit(`/zh-Hant/${EVENT}?ref=ALICE1`);
	assert.equal(returnUrl(), `/zh-Hant/${EVENT}?ref=ALICE1`);
});

void test("the login link leaves out a code that could not be saved for the person who was signed in", async () => {
	const returnUrl = () => new URL(getLoginHref(), "http://localhost").searchParams.get("returnUrl");

	await open("?ref=ALICE1");
	signIn("erin");
	visit(`/zh-Hant/${EVENT}?ref=ALICE1`, "reload");
	assert.equal(returnUrl(), `/zh-Hant/${EVENT}`);
	signIn("erin");
	assert.equal(pendingCode(), "ALICE1", "it is still there when the same person signs in again");

	await open("?ref=DAVE02");
	assert.equal(returnUrl(), `/zh-Hant/${EVENT}?ref=DAVE02`, "nobody has signed in since this one was opened");
});

void test("the referral link leads to the event page in the visitor's language", () => {
	assert.equal(buildReferralUrl("https://tickets.example", "en", "sitcon-demo", "ALICE1"), "https://tickets.example/en/sitcon-demo?ref=ALICE1");
});
