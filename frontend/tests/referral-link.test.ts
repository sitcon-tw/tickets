import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { getLoginHref } from "../lib/utils/login-url";
import {
	buildReferralUrl,
	clearStoredReferral,
	dropReferralCode,
	getPendingReferralCode,
	normalizeReferralCode,
	readStoredReferral,
	rememberReferralLink,
	resolveFormReferralCode,
	settleReferralCode,
	storeTypedReferralCode
} from "../lib/utils/referral-link";
import { openBrowser, visit } from "./browser";

const DAY = 24 * 60 * 60 * 1000;

// A link counts once per page load, and all tests share one, so each test uses its own event
let eventSlug = "";
let eventCount = 0;

beforeEach(() => {
	openBrowser();
	eventSlug = `event-${++eventCount}`;
});

const open = (query: string, how?: Parameters<typeof visit>[1]) => {
	visit(`/zh-Hant/${eventSlug}${query}`, how);
	rememberReferralLink(eventSlug);
};
const formCode = (accountCode: string | null, now = Date.now()) => resolveFormReferralCode(readStoredReferral(eventSlug), accountCode, now);

void test("the link that was opened last counts", () => {
	open("?ref=ALICE1");
	open("?ref=DAVE02");
	assert.equal(getPendingReferralCode(eventSlug), "DAVE02");
});

void test("showing the same page again is not opening the link again", () => {
	open("?ref=DAVE02");
	open("?ref=ALICE1", "reload");
	assert.equal(getPendingReferralCode(eventSlug), "DAVE02");
	open("?ref=BOB234", "back_forward");
	assert.equal(getPendingReferralCode(eventSlug), "DAVE02");

	// Coming back from the form without loading the page again
	settleReferralCode(eventSlug, "DAVE02");
	open("?ref=DAVE02");
	assert.equal(getPendingReferralCode(eventSlug), null);
});

void test("codes are kept per event", () => {
	open("?ref=ALICE1");
	assert.equal(getPendingReferralCode("another-event"), null);
});

void test("a code from before codes were kept per event is still used, until this event is done with it", () => {
	localStorage.setItem("referralCode", "ALICE1");
	open("");
	assert.equal(getPendingReferralCode(eventSlug), "ALICE1");

	settleReferralCode(eventSlug, "ALICE1");
	open("");
	assert.equal(getPendingReferralCode(eventSlug), null);
	assert.equal(localStorage.getItem("referralCode"), "ALICE1", "it may belong to another event");

	clearStoredReferral(eventSlug);
	assert.equal(localStorage.getItem("referralCode"), null);
});

void test("saving a code on the account leaves a newer one alone", () => {
	open("?ref=ALICE1");
	open("?ref=DAVE02");
	settleReferralCode(eventSlug, "ALICE1");
	assert.equal(getPendingReferralCode(eventSlug), "DAVE02");
});

void test("a link that can't be used, like someone's own, is as good as not opened", t => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	open("?ref=ALICE1");
	t.mock.timers.setTime(2000);
	storeTypedReferralCode(eventSlug, "");
	t.mock.timers.setTime(3000);
	open("?ref=MYOWN234");
	assert.equal(getPendingReferralCode(eventSlug), "MYOWN234");

	dropReferralCode(eventSlug, "ALICE1");
	assert.equal(getPendingReferralCode(eventSlug), "MYOWN234", "only the link it is about");
	dropReferralCode(eventSlug, "MYOWN234");
	assert.equal(getPendingReferralCode(eventSlug), "ALICE1", "the friend's link is still to be saved");
	assert.equal(formCode(null), "", "and the code stays removed from the form");

	dropReferralCode(eventSlug, "ALICE1");
	assert.equal(getPendingReferralCode(eventSlug), null);
});

void test("codes are written the way the backend stores them", () => {
	assert.equal(normalizeReferralCode(" alice1 "), "ALICE1");
	assert.equal(normalizeReferralCode("   "), null);
	assert.equal(normalizeReferralCode(null), null);
	assert.equal(normalizeReferralCode("A".repeat(33)), null);
});

void test("unreadable storage is the same as an empty one", () => {
	localStorage.setItem(`referral:v1:${eventSlug}`, "{not json");
	assert.deepEqual(readStoredReferral(eventSlug), {});
	localStorage.setItem(`referral:v1:${eventSlug}`, JSON.stringify({ code: 5, typed: "ALICE1" }));
	assert.equal(readStoredReferral(eventSlug).code, undefined);
	assert.equal(readStoredReferral(eventSlug).typed, "ALICE1");
});

void test("the form starts with the link, then the account", () => {
	assert.equal(formCode(null), "");
	assert.equal(formCode("ALICE1"), "ALICE1");
	open("?ref=DAVE02");
	assert.equal(formCode("ALICE1"), "DAVE02");
});

void test("the form keeps what the visitor entered, also when they removed the code", () => {
	open("?ref=ALICE1");
	storeTypedReferralCode(eventSlug, "");
	assert.equal(formCode("ALICE1"), "");
	storeTypedReferralCode(eventSlug, "BOB234");
	assert.equal(formCode("ALICE1"), "BOB234");
	// Like the other answers, for a day
	assert.equal(formCode("ALICE1", Date.now() + DAY + 1000), "ALICE1");
});

void test("a link opened after that wins, also once it is saved on the account", t => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	storeTypedReferralCode(eventSlug, "");
	t.mock.timers.setTime(2000);
	open("?ref=DAVE02");
	assert.equal(formCode(null), "DAVE02");
	settleReferralCode(eventSlug, "DAVE02");
	assert.equal(formCode("DAVE02"), "DAVE02");
});

void test("signing in returns to the same page with the referral code", () => {
	const returnUrl = () => new URL(getLoginHref(), "http://localhost").searchParams.get("returnUrl");

	open("?ref=ALICE1");
	assert.equal(returnUrl(), `/zh-Hant/${eventSlug}?ref=ALICE1`);
	// The code is not in the URL of the next pages, and the login link may be opened on another device
	visit(`/en/${eventSlug}/ticket/general?inv=INVITE`);
	assert.equal(returnUrl(), `/en/${eventSlug}/ticket/general?inv=INVITE&ref=ALICE1`);
	visit("/zh-Hant/my-registration");
	assert.equal(returnUrl(), "/zh-Hant/my-registration");

	visit(`/zh-Hant/login/?returnUrl=${encodeURIComponent(`/zh-Hant/${eventSlug}?ref=ALICE1`)}&error=token_expired`);
	assert.equal(returnUrl(), `/zh-Hant/${eventSlug}?ref=ALICE1`);
	visit("/zh-Hant/login/");
	assert.equal(getLoginHref(), "/login/");
});

void test("the referral link leads to the event page in the visitor's language", () => {
	assert.equal(buildReferralUrl("https://tickets.example", "en", "sitcon-demo", "ALICE1"), "https://tickets.example/en/sitcon-demo?ref=ALICE1");
});
