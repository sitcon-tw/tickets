import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, EVENT_ADMIN_PERMISSIONS, PERMISSION_ENTRIES } from "../src/permissions";

const scopeOf = (key: string) => PERMISSION_ENTRIES.find(entry => entry.key === key)?.scope;

describe("referral permissions", () => {
	it("apply to the events a user may manage", () => {
		expect([scopeOf("referrals:view"), scopeOf("referrals:draw")]).toEqual(["event", "event"]);
	});

	it("are not part of the built-in event admin role", () => {
		expect(EVENT_ADMIN_PERMISSIONS.filter(permission => permission.startsWith("referrals:"))).toEqual([]);
	});
});

it("the event admin role has every event permission except deleting events and referrals", () => {
	const left = ALL_PERMISSIONS.filter(permission => scopeOf(permission) === "event" && !EVENT_ADMIN_PERMISSIONS.includes(permission));
	expect(left).toEqual(["events:delete", "referrals:view", "referrals:draw"]);
});
