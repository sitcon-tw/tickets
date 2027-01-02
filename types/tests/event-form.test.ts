import type { Event } from "@sitcontix/types";
import { describe, expect, it } from "vitest";
import { formStateFromEvent, preRegistrationStartToSend } from "../../frontend/app/[locale]/admin/events/event-form";

const STORED = new Date("2027-01-20T05:30:00Z");
const CHANGED = "2027-01-21T09:15";

const eventWith = (preRegistrationStart: Date | null): Event => ({
	id: "event",
	name: { "zh-Hant": "測試活動" },
	startDate: new Date("2027-03-01T01:00:00Z"),
	endDate: new Date("2027-03-01T09:00:00Z"),
	preRegistrationStart,
	isActive: true,
	createdAt: new Date("2027-01-01T00:00:00Z"),
	updatedAt: new Date("2027-01-01T00:00:00Z")
});

/** What is sent after the form was opened with this event and, if given, the field was set to `value` */
function sentFor(event: Event | null, value?: string) {
	const form = formStateFromEvent(event);
	return preRegistrationStartToSend(value === undefined ? form : { ...form, preRegistrationStart: value }, event);
}

describe("the pre-registration start sent when an event is updated", () => {
	it("is left out when the field was not touched", () => {
		expect(sentFor(eventWith(STORED))).toBeUndefined();
		expect(sentFor(eventWith(null))).toBeUndefined();
	});

	it("is left out when the stored time has seconds, which the field can't show", () => {
		expect(sentFor(eventWith(new Date("2027-01-20T01:00:59Z")))).toBeUndefined();
	});

	it("is the new time when it was changed or set for the first time", () => {
		for (const stored of [STORED, null]) expect(sentFor(eventWith(stored), CHANGED)).toEqual(new Date("2027-01-21T01:15:00Z"));
	});

	it("is null when the field was cleared", () => {
		expect(sentFor(eventWith(STORED), "")).toBeNull();
	});
});

describe("the pre-registration start sent when an event is created", () => {
	it("is always there, null when the field is empty", () => {
		expect(sentFor(null)).toBeNull();
		expect(sentFor(null, CHANGED)).toEqual(new Date("2027-01-21T01:15:00Z"));
	});
});
