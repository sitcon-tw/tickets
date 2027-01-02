import { describe, expect, it } from "vitest";
import { EventCreateRequestSchema, EventUpdateRequestSchema, PublicEventDetailSchema } from "../src/event";
import { PublicReferralRankingDataSchema, ReferralDrawRequestSchema, ReferralSourceUpdateRequestSchema, ReferralValidationSchema } from "../src/referral";

const event = {
	id: "event",
	name: { en: "Event" },
	startDate: "2027-03-01T01:00:00Z",
	endDate: "2027-03-01T09:00:00Z",
	isActive: true,
	createdAt: "2027-01-01T00:00:00Z",
	updatedAt: "2027-01-01T00:00:00Z"
};

describe("responses of a backend from before pre-registration", () => {
	it("are still accepted", () => {
		expect(PublicEventDetailSchema.parse(event)).not.toHaveProperty("salePhase");
		expect(ReferralValidationSchema.parse({ isValid: true, referrerName: "Alice" })).toEqual({ isValid: true, referrerName: "Alice" });
		const ranking = { rankings: [], currentUserRank: null, currentUserReferralCount: null, totalParticipants: 0 };
		expect(PublicReferralRankingDataSchema.parse(ranking)).toEqual(ranking);
	});
});

describe("preRegistrationStart", () => {
	it("is a date, null to clear it, or left out", () => {
		const { name, startDate, endDate } = event;
		for (const [schema, rest] of [
			[EventCreateRequestSchema, { name, startDate, endDate }],
			[EventUpdateRequestSchema, {}]
		] as const) {
			expect(schema.parse({ ...rest, preRegistrationStart: "2027-01-15T12:00:00Z" }).preRegistrationStart).toEqual(new Date("2027-01-15T12:00:00Z"));
			expect(schema.parse({ ...rest, preRegistrationStart: null }).preRegistrationStart).toBeNull();
			expect(schema.parse(rest)).not.toHaveProperty("preRegistrationStart");
		}
	});
});

describe("ReferralSourceUpdateRequestSchema", () => {
	it("trims the code and limits its length", () => {
		expect(ReferralSourceUpdateRequestSchema.parse({ code: " alice1 " })).toEqual({ code: "alice1" });
		expect(ReferralSourceUpdateRequestSchema.safeParse({ code: "  " }).success).toBe(false);
		expect(ReferralSourceUpdateRequestSchema.safeParse({ code: "A".repeat(33) }).success).toBe(false);
	});
});

describe("ReferralDrawRequestSchema", () => {
	it("needs an event and accepts any text as seed", () => {
		expect(ReferralDrawRequestSchema.parse({ eventId: "event" })).toEqual({ eventId: "event", minReferrals: 1, drawCount: 1 });
		expect(ReferralDrawRequestSchema.parse({ eventId: "event", seed: "公開抽獎 2027" }).seed).toBe("公開抽獎 2027");
		expect(ReferralDrawRequestSchema.safeParse({}).success).toBe(false);
		expect(ReferralDrawRequestSchema.safeParse({ eventId: "event", seed: "" }).success).toBe(false);
	});
});
