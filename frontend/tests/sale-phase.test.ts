import type { PublicEventDetail } from "@sitcontix/types";
import assert from "node:assert/strict";
import { test } from "node:test";
import { currentSalePhase, getEventStage, hasAvailableTicket, isSaleOver, nextMoment, nextSaleStart } from "../lib/utils/sale-phase";

const at = (time: string) => new Date(`2027-01-30T${time}+08:00`);
const preRegistrationStart = at("10:00:00");
const saleOpensAt = at("20:00:00");

type Sale = Pick<PublicEventDetail, "salePhase" | "saleOpensAt" | "preRegistrationStart">;

void test("an open page moves on when pre-registration and the ticket sale start", () => {
	const loaded: Sale = { salePhase: "upcoming", preRegistrationStart, saleOpensAt };

	assert.equal(currentSalePhase(loaded, at("09:59:59")), "upcoming");
	assert.equal(currentSalePhase(loaded, at("10:00:00")), "preRegistration");
	assert.equal(currentSalePhase(loaded, at("19:59:59")), "preRegistration");
	assert.equal(currentSalePhase(loaded, at("20:00:00")), "open");
});

void test("another ticket that opens later does not change what the backend said", () => {
	assert.equal(currentSalePhase({ salePhase: "open", saleOpensAt }, at("12:00:00")), "open");
	assert.equal(currentSalePhase({ salePhase: "closed", saleOpensAt }, at("12:00:00")), "closed");
	assert.equal(currentSalePhase({ salePhase: "closed", saleOpensAt }, at("20:00:00")), "open");
	assert.equal(currentSalePhase({ salePhase: "closed", preRegistrationStart, saleOpensAt: null }, at("21:00:00")), "closed");
});

void test("the page has one stage for every state of the event", () => {
	const now = at("12:00:00");
	const stage = (sale: Sale, hasTicket = false) => getEventStage(sale, hasTicket, now);

	assert.equal(stage({ salePhase: "upcoming", preRegistrationStart: null, saleOpensAt }), "beforeSale");
	assert.equal(stage({ salePhase: "upcoming", preRegistrationStart: at("15:00:00"), saleOpensAt }), "beforePreRegistration");
	assert.equal(stage({ salePhase: "preRegistration", preRegistrationStart, saleOpensAt }), "preRegistration");
	assert.equal(stage({ salePhase: "open", preRegistrationStart, saleOpensAt: null }), "open");
	assert.equal(stage({ salePhase: "closed", preRegistrationStart, saleOpensAt: null }), "closed");
	for (const salePhase of ["upcoming", "preRegistration", "open", "closed", undefined] as const) assert.equal(stage({ salePhase }, true), "registered");
});

void test("when nobody knows whether the visitor has a ticket, the page doesn't go by the sale", () => {
	for (const salePhase of ["upcoming", "preRegistration", "open", "closed", undefined] as const) assert.equal(getEventStage({ salePhase }, null, at("12:00:00")), "unknown");
});

void test("without a sale phase (an older backend) the page stays as it was", () => {
	assert.equal(getEventStage({ saleOpensAt: undefined }, false, at("21:00:00")), "legacy");
});

void test("the sale is only over when no other ticket is scheduled", () => {
	const now = at("12:00:00");
	assert.equal(isSaleOver({ salePhase: "closed", saleOpensAt: null }, now), true);
	assert.equal(isSaleOver({ salePhase: "closed", saleOpensAt }, now), false);
	assert.equal(isSaleOver({ salePhase: "upcoming", saleOpensAt: null }, now), false);
	assert.deepEqual(nextSaleStart({ saleOpensAt }, now), saleOpensAt);
	assert.equal(nextSaleStart({ saleOpensAt }, saleOpensAt), null);
});

void test("only tickets that can be picked right now count as available", () => {
	const now = at("12:00:00");
	const ticket = { saleStart: at("11:00:00"), saleEnd: at("13:00:00"), available: 5, requireInviteCode: false };
	const available = (changes: Partial<typeof ticket>, invited = false) => hasAvailableTicket([{ ...ticket, ...changes }], { invited }, now);

	assert.equal(available({}), true);
	assert.equal(available({ available: 0 }), false);
	assert.equal(available({ saleStart: at("12:00:01") }), false);
	assert.equal(available({ saleEnd: at("11:59:59") }), false);
	// Invited tickets are available long before the others and must not look like the ticket sale
	assert.equal(available({ requireInviteCode: true }), false);
	assert.equal(available({ requireInviteCode: true }, true), true);
	assert.equal(hasAvailableTicket([], { invited: false }, now), false);
});

void test("the next moment is the earliest one that is still ahead", () => {
	assert.deepEqual(nextMoment([null, saleOpensAt, undefined, preRegistrationStart], at("09:00:00")), preRegistrationStart);
	assert.deepEqual(nextMoment([saleOpensAt, preRegistrationStart], preRegistrationStart), saleOpensAt);
	assert.equal(nextMoment([saleOpensAt], saleOpensAt), null);
});
