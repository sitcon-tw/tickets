import assert from "node:assert/strict";
import { test } from "node:test";
import { noteServerDate, serverNow } from "../lib/utils/server-clock";

const MINUTE = 60_000;

void test("the server's time is used even when the clock of the device is wrong", t => {
	// This device is an hour behind
	const deviceTime = Date.parse("2027-01-30T19:00:00+08:00");
	t.mock.timers.enable({ apis: ["Date"], now: deviceTime });
	assert.equal(serverNow().getTime(), deviceTime, "nothing else is known before the first response");

	noteServerDate(null);
	noteServerDate("not a date");
	assert.equal(serverNow().getTime(), deviceTime);

	noteServerDate("Sat, 30 Jan 2027 12:00:00 GMT");
	assert.equal(serverNow().toISOString(), "2027-01-30T12:00:00.000Z");

	t.mock.timers.setTime(deviceTime + MINUTE);
	assert.equal(serverNow().toISOString(), "2027-01-30T12:01:00.000Z");

	// A response that took 20 seconds carries an old date, which must not turn the clock back
	noteServerDate("Sat, 30 Jan 2027 12:00:40 GMT");
	assert.equal(serverNow().toISOString(), "2027-01-30T12:01:00.000Z");
});
