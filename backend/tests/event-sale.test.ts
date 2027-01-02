import { canViewReferralCode, getEventSaleStatus } from "#utils/event-sale";
import assert from "node:assert/strict";
import { test } from "node:test";

const NOW = new Date("2027-01-15T12:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60 * 1000);

const ticket = (saleStart: Date | null, saleEnd: Date | null, overrides: { isActive?: boolean; hidden?: boolean; requireInviteCode?: boolean } = {}) => ({
	isActive: true,
	hidden: false,
	requireInviteCode: false,
	saleStart,
	saleEnd,
	...overrides
});
const status = (tickets: ReturnType<typeof ticket>[], preRegistrationStart: Date | null = null) => getEventSaleStatus({ preRegistrationStart }, tickets, NOW);

void test("before the sale, the phase depends on the pre-registration time", () => {
	const tickets = [ticket(at(60), at(120))];

	assert.deepEqual(status(tickets), { salePhase: "upcoming", saleOpensAt: at(60) });
	assert.deepEqual(status(tickets, at(1)), { salePhase: "upcoming", saleOpensAt: at(60) });
	assert.deepEqual(status(tickets, at(-1)), { salePhase: "preRegistration", saleOpensAt: at(60) });
});

void test("invited, hidden and inactive tickets don't open the sale", () => {
	const general = ticket(at(60), at(120));
	const onSale = [at(-60), at(120)] as const;

	for (const other of [ticket(...onSale, { requireInviteCode: true }), ticket(...onSale, { hidden: true }), ticket(...onSale, { isActive: false })]) {
		assert.deepEqual(status([other, general]), { salePhase: "upcoming", saleOpensAt: at(60) });
		assert.deepEqual(status([other, general], at(-1)), { salePhase: "preRegistration", saleOpensAt: at(60) });
		assert.deepEqual(status([other]), { salePhase: "upcoming", saleOpensAt: null });
	}
	assert.deepEqual(status([ticket(at(30), at(120), { requireInviteCode: true }), general]).saleOpensAt, at(60));
});

void test("one ticket on sale is enough to be open, whatever the pre-registration time", () => {
	assert.deepEqual(status([ticket(at(-60), at(60)), ticket(at(30), at(120))]), { salePhase: "open", saleOpensAt: at(30) });
	assert.deepEqual(status([ticket(at(-60), at(60))], at(30)), { salePhase: "open", saleOpensAt: null });
});

void test("a ticket without a start is on sale already, one without an end stays on sale", () => {
	assert.equal(status([ticket(null, null)]).salePhase, "open");
	assert.equal(status([ticket(null, at(1))]).salePhase, "open");
	assert.equal(status([ticket(null, at(-1))]).salePhase, "closed");
	assert.equal(status([ticket(at(-1), null)]).salePhase, "open");
});

void test("after the sale the event is closed, also between two sale periods", () => {
	assert.deepEqual(status([ticket(at(-120), at(-60))], at(-200)), { salePhase: "closed", saleOpensAt: null });
	assert.deepEqual(status([ticket(at(-120), at(-60)), ticket(at(90), at(120)), ticket(at(60), at(120))]), { salePhase: "closed", saleOpensAt: at(60) });
});

void test("the start and the end themselves are included", () => {
	assert.deepEqual(status([ticket(NOW, at(60))]), { salePhase: "open", saleOpensAt: null });
	assert.equal(status([ticket(at(-60), NOW)]).salePhase, "open");
	assert.equal(status([ticket(at(60), null)], NOW).salePhase, "preRegistration");
});

void test("an event without tickets has not started its sale", () => {
	assert.deepEqual(status([]), { salePhase: "upcoming", saleOpensAt: null });
	assert.deepEqual(status([], at(-1)), { salePhase: "preRegistration", saleOpensAt: null });
});

void test("a referral code is visible from pre-registration on, and always with a ticket", () => {
	assert.deepEqual(
		(["upcoming", "preRegistration", "open", "closed"] as const).map(phase => canViewReferralCode(phase, false)),
		[false, true, true, true]
	);
	assert.equal(canViewReferralCode("upcoming", true), true);
});
