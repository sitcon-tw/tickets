// Visitors may be anywhere, so the tests run somewhere else than in Taiwan
process.env.TZ = "America/New_York";

import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDateTime, formatTaiwanDateTime } from "../lib/utils/timezone";

const saleStart = new Date("2027-01-30T20:00:00+08:00");

void test("times are shown in Taiwan time and say so", () => {
	assert.equal(formatTaiwanDateTime(saleStart, "zh-Hant"), "2027/01/30\u00a020:00（台灣時間）");
	assert.equal(formatTaiwanDateTime(saleStart, "en"), "2027/01/30\u00a020:00 (Taiwan time, UTC+8)");
});

void test("the date is the one in Taiwan, also just after midnight", () => {
	assert.equal(new Date("2027-01-31T00:05:00+08:00").getDate(), 30);
	assert.equal(formatDateTime(new Date("2027-01-31T00:05:00+08:00")), "2027/01/31 00:05");
});
