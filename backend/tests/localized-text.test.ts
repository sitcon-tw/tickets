import prisma from "#config/database";
import type { Prisma } from "#prisma/generated/prisma/client";
import publicCalendarRoutes from "#routes/public/calendar";
import { sendRegistrationConfirmation } from "#utils/email";
import { SESClient, type SendEmailCommand } from "@aws-sdk/client-ses";
import type { FastifyInstance } from "fastify";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, mock, test } from "node:test";
import { buildTestApp, createTestUser } from "./helpers/app";

const MAP_LINK = "https://maps.example.com/venue";

let app: FastifyInstance;
const sentEmails: string[] = [];

before(async () => {
	// The calendar route would otherwise keep a connection open, and the tests would never end
	process.env.REDIS_DISABLED = "true";
	process.env.AWS_SES_REGION = "us-east-1";
	process.env.AWS_ACCESS_KEY_ID = "test";
	process.env.AWS_SECRET_ACCESS_KEY = "test";
	// Keeps every email in memory: nothing is sent
	mock.method(SESClient.prototype, "send", (command: SendEmailCommand) => {
		sentEmails.push(command.input.Message?.Body?.Html?.Data ?? "");
		return Promise.resolve({});
	});

	app = await buildTestApp(publicCalendarRoutes);
});

after(async () => {
	await app.close();
	await prisma.$disconnect();
});

function createEvent(data: Partial<Prisma.EventCreateInput>) {
	return prisma.event.create({
		data: {
			name: { "zh-Hant": "測試活動", en: "Test event" },
			slug: randomUUID(),
			startDate: new Date("2099-03-01T01:00:00Z"),
			endDate: new Date("2099-03-01T09:00:00Z"),
			tickets: { create: { name: { "zh-Hant": "一般票", en: "General" }, price: 0, quantity: 10 } },
			...data
		},
		include: { tickets: true }
	});
}

/** The lines of the event's calendar file, with folded lines joined */
async function calendarLines(data: Partial<Prisma.EventCreateInput>): Promise<string[]> {
	const event = await createEvent(data);
	const response = await app.inject({ method: "GET", url: `/events/${event.slug}/calendar.ics` });
	assert.equal(response.statusCode, 200, response.body);
	return response.body
		.trimEnd()
		.replaceAll("\r\n ", "")
		.split(/\r\n|\r|\n/);
}

/** The description and location of the event in its calendar file */
async function calendarEntry(data: Partial<Prisma.EventCreateInput>) {
	const lines = await calendarLines(data);
	const entry = lines.slice(lines.indexOf("BEGIN:VEVENT"));
	const property = (name: string) => entry.find(line => line.startsWith(`${name}:`))?.slice(name.length + 1) ?? "";
	return { description: property("DESCRIPTION"), location: property("LOCATION") };
}

/** What the confirmation email shows below the calendar links: the event's location */
async function emailLocation(data: Partial<Prisma.EventCreateInput>): Promise<string> {
	const event = await createEvent(data);
	const user = await createTestUser();
	sentEmails.length = 0;
	await sendRegistrationConfirmation({ id: randomUUID(), userId: user.id, email: user.email, formData: {} }, event, event.tickets[0], "https://tickets.example.com/my-registration");
	assert.equal(sentEmails.length, 1);
	const location = sentEmails[0].match(/Google Calendar\s*<\/a>\s*<br \/>([\s\S]*?)<\/td>/)?.[1];
	assert.ok(location !== undefined, "the email has no location");
	return location.trim();
}

const description = { "zh-Hant": "活動描述", en: "Event description" };

void test("the calendar uses the event description when the plain description has no text", async () => {
	const withoutText: Prisma.InputJsonValue[] = [{}, { en: "", "zh-Hant": "" }, { en: "  ", "zh-Hant": " \n " }];
	for (const plainDescription of [undefined, ...withoutText]) {
		const entry = await calendarEntry({ plainDescription, description });
		assert.equal(entry.description, "活動描述", JSON.stringify(plainDescription));
	}
});

void test("the calendar uses the plain description when it has text in any language", async () => {
	assert.equal((await calendarEntry({ plainDescription: { en: "Plain", "zh-Hant": "純文字" }, description })).description, "純文字");
	assert.equal((await calendarEntry({ plainDescription: { en: "Plain", "zh-Hant": "" }, description })).description, "Plain");
});

void test("the calendar treats a blank translation as missing", async () => {
	const entry = await calendarEntry({ description: { "zh-Hant": "   ", en: "Event description" }, locationText: { "zh-Hant": " ", en: "Venue" } });
	assert.deepEqual(entry, { description: "Event description", location: "Venue" });
});

void test("the calendar has no description or location when the event has none", async () => {
	const blank = { en: "", "zh-Hant": " " };
	assert.deepEqual(await calendarEntry({ plainDescription: blank, description: blank, locationText: blank }), { description: "", location: "" });
});

void test("the calendar stays well formed when the description has several lines", async () => {
	const text = "# 示範活動\n\n- 時間：三月, 星期三; 上午\r\n- 地點: 示範會議中心";
	const empty = { en: "", "zh-Hant": "" };
	for (const data of [{ plainDescription: empty, description: { "zh-Hant": text } }, { description: { "zh-Hant": text } }, { plainDescription: { "zh-Hant": text } }]) {
		const lines = await calendarLines(data);
		assert.deepEqual(
			lines.filter(line => !/^[A-Z][A-Z\d-]*[:;]/.test(line)),
			[],
			"every line starts with a property name"
		);
		assert.ok(lines.includes("X-WR-CALDESC:# 示範活動 - 時間：三月, 星期三; 上午 - 地點: 示範會議中心"));
		assert.ok(lines.includes("DESCRIPTION:# 示範活動\\n\\n- 時間：三月\\, 星期三\\; 上午\\n- 地點: 示範會議中心"));
	}
});

void test("the confirmation email gives the map link a text when the event has no location name", async () => {
	const withoutText: Prisma.InputJsonValue[] = [{}, { en: "", "zh-Hant": "" }, { en: " ", "zh-Hant": " " }];
	for (const locationText of [undefined, ...withoutText]) {
		const location = await emailLocation({ locationText, mapLink: MAP_LINK });
		assert.match(location, new RegExp(`^<a href="${MAP_LINK}"[^>]*>查看地圖</a>$`), JSON.stringify(locationText));
	}
});

void test("the confirmation email shows the location name when there is one", async () => {
	const locationText = { "zh-Hant": "示範會議中心", en: "Demo Convention Center" };
	assert.match(await emailLocation({ locationText, mapLink: MAP_LINK }), new RegExp(`^<a href="${MAP_LINK}"[^>]*>示範會議中心</a>$`));
	assert.equal(await emailLocation({ locationText }), "示範會議中心");
	assert.equal(await emailLocation({ locationText: { "zh-Hant": " ", en: "Demo Convention Center" } }), "Demo Convention Center");
	assert.equal(await emailLocation({}), "");
});
