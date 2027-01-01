/**
 * Fictional data for local development: one event with its tickets, accounts, registrations and referral codes.
 * Ids are fixed so that documentation and manual test steps can refer to them.
 *
 * The rows are what the application itself would have written. In particular, cancelling a registration keeps its
 * `referredBy` and its own referral code, but removes its ReferralUsage and gives back the seat and the invitation code use.
 */

import type { Prisma, PrismaClient } from "#prisma/generated/prisma/client";
import type { FieldFilter, Permission } from "@sitcontix/types";

export const DEMO_EVENT_ID = "demo-event";
export const DEMO_EVENT_SLUG = "sitcon-demo";
export const DEMO_INVITATION_CODE = "DEMO-INVITE";

const TICKETS = { general: "demo-ticket-general", student: "demo-ticket-student", invited: "demo-ticket-invited" };
const ROLES = { userManager: "demo-role-user-manager", eventStaff: "demo-role-event-staff" };
const FIELDS = { nickname: "demo-field-nickname", diet: "demo-field-diet", topics: "demo-field-topics", school: "demo-field-school" };
const INVITATION_CODE_ID = "demo-invitation-code";

const userId = (account: string) => `demo-user-${account}`;
const emailOf = (account: string) => `${account}@example.com`;

const DAY_MS = 24 * 60 * 60 * 1000;

/** `hour` o'clock in Taiwan (UTC+8), `days` days after `now` */
function taiwanTime(now: Date, days: number, hour: number): Date {
	const local = new Date(now.getTime() + 8 * 60 * 60 * 1000 + days * DAY_MS);
	return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour - 8));
}

interface SeedOptions {
	/** Open general and student tickets right away instead of 30 days from now */
	saleOpen?: boolean;
	now?: Date;
}

export async function seedDemoData(prisma: PrismaClient, { saleOpen = false, now = new Date() }: SeedOptions = {}): Promise<void> {
	const at = (days: number, hour = 12) => taiwanTime(now, days, hour);
	const saleStart = at(saleOpen ? -1 : 30, 20);
	const saleEnd = at(60, 20);

	const roles = [
		{ id: ROLES.userManager, name: "使用者管理員", description: "只能檢視與修改使用者", permissions: ["users:view", "users:update"] },
		{ id: ROLES.eventStaff, name: "活動工作人員（唯讀）", description: "只能檢視活動、報名與推薦碼", permissions: ["events:view", "registrations:view", "referrals:view"] }
	] satisfies { id: string; name: string; description: string; permissions: Permission[] }[];

	const assignedEvents = JSON.stringify([DEMO_EVENT_ID]);
	const accounts: { account: string; name: string; access?: Pick<Prisma.UserCreateManyInput, "role" | "roleId" | "permissions"> }[] = [
		{ account: "admin", name: "測試管理員", access: { role: "admin" } },
		{ account: "user-manager", name: "測試使用者管理員", access: { role: "custom", roleId: ROLES.userManager } },
		{ account: "event-admin", name: "測試活動管理員", access: { role: "eventAdmin", permissions: assignedEvents } },
		{ account: "event-staff", name: "測試工作人員", access: { role: "custom", roleId: ROLES.eventStaff, permissions: assignedEvents } },
		{ account: "alice", name: "測試 Alice" },
		{ account: "bob", name: "測試 Bob" },
		{ account: "carol", name: "測試 Carol" },
		{ account: "dave", name: "測試 Dave" },
		{ account: "erin", name: "測試 Erin" }
	];

	const schoolOnlyForStudents: FieldFilter = {
		enabled: true,
		action: "display",
		operator: "and",
		conditions: [{ type: "ticket", ticketId: TICKETS.student }]
	};

	// In chronological order, so that a referrer always comes before the people they referred
	const registrations: { id: string; account: string; daysAgo: number; status: "confirmed" | "cancelled"; diet: string; referralCode?: string; usedCode?: string }[] = [
		{ id: "demo-reg-dave-1", account: "dave", daysAgo: 9, status: "cancelled", diet: "葷食", referralCode: "DAVE01" },
		{ id: "demo-reg-alice", account: "alice", daysAgo: 8, status: "confirmed", diet: "素食", referralCode: "ALICE1", usedCode: "DAVE01" },
		{ id: "demo-reg-bob", account: "bob", daysAgo: 7, status: "confirmed", diet: "葷食", usedCode: "ALICE1" },
		{ id: "demo-reg-carol", account: "carol", daysAgo: 6, status: "cancelled", diet: "葷食", usedCode: "ALICE1" },
		{ id: "demo-reg-dave-2", account: "dave", daysAgo: 5, status: "confirmed", diet: "葷食", referralCode: "DAVE02" }
	];
	const seatsTaken = registrations.filter(registration => registration.status === "confirmed").length;
	const ownerOf = (code: string | undefined) => registrations.find(registration => registration.referralCode === code);

	await prisma.$transaction(async tx => {
		await tx.event.create({
			data: {
				id: DEMO_EVENT_ID,
				slug: DEMO_EVENT_SLUG,
				name: { "zh-Hant": "SITCON 示範年會", en: "SITCON Demo Conference" },
				description: { "zh-Hant": "這是本機開發用的**虛構活動**，不是真實的報名。", en: "This is a **fictional event** for local development, not a real registration." },
				plainDescription: { "zh-Hant": "本機開發用的虛構活動", en: "A fictional event for local development" },
				locationText: { "zh-Hant": "示範會議中心", en: "Demo Convention Center" },
				startDate: at(75, 9),
				endDate: at(75, 17),
				editDeadline: at(68, 20)
			}
		});

		await tx.ticket.createMany({
			data: [
				{
					id: TICKETS.general,
					eventId: DEMO_EVENT_ID,
					order: 0,
					name: { "zh-Hant": "一般票", en: "General Ticket" },
					description: { "zh-Hant": "任何人都可以索取。", en: "Open to everyone." },
					price: 0,
					quantity: 100,
					saleStart,
					saleEnd
				},
				{
					id: TICKETS.student,
					eventId: DEMO_EVENT_ID,
					order: 1,
					name: { "zh-Hant": "學生票", en: "Student Ticket" },
					description: { "zh-Hant": "報到時需出示學生證。", en: "Please bring your student ID." },
					price: 0,
					quantity: 100,
					saleStart,
					saleEnd
				},
				{
					id: TICKETS.invited,
					eventId: DEMO_EVENT_ID,
					order: 2,
					name: { "zh-Hant": "邀請票", en: "Invited Ticket" },
					description: { "zh-Hant": "需要邀請碼。", en: "Requires an invitation code." },
					price: 0,
					quantity: 50,
					soldCount: seatsTaken,
					saleStart: at(-10, 12),
					saleEnd,
					requireInviteCode: true
				}
			]
		});

		await tx.eventFormFields.createMany({
			data: [
				{
					id: FIELDS.nickname,
					eventId: DEMO_EVENT_ID,
					order: 0,
					type: "text",
					name: { "zh-Hant": "識別證上的暱稱", en: "Nickname on your badge" },
					description: { "zh-Hant": "最多 20 個字。", en: "Up to 20 characters." },
					validater: "^.{1,20}$",
					validaterMessage: { "zh-Hant": "暱稱最多 20 個字", en: "The nickname can have up to 20 characters" },
					required: true
				},
				{
					id: FIELDS.diet,
					eventId: DEMO_EVENT_ID,
					order: 1,
					type: "radio",
					name: { "zh-Hant": "飲食習慣", en: "Dietary preference" },
					values: [
						{ "zh-Hant": "葷食", en: "No restriction" },
						{ "zh-Hant": "素食", en: "Vegetarian" }
					],
					enableOther: true,
					required: true
				},
				{
					id: FIELDS.topics,
					eventId: DEMO_EVENT_ID,
					order: 2,
					type: "checkbox",
					name: { "zh-Hant": "感興趣的主題", en: "Topics you are interested in" },
					values: [
						{ "zh-Hant": "開放原始碼", en: "Open source" },
						{ "zh-Hant": "資訊安全", en: "Security" },
						{ "zh-Hant": "人工智慧", en: "Artificial intelligence" }
					]
				},
				{
					id: FIELDS.school,
					eventId: DEMO_EVENT_ID,
					order: 3,
					type: "text",
					name: { "zh-Hant": "就讀學校", en: "School" },
					required: true,
					filters: schoolOnlyForStudents as unknown as Prisma.InputJsonObject
				}
			]
		});

		await tx.invitationCode.create({
			data: { id: INVITATION_CODE_ID, ticketId: TICKETS.invited, code: DEMO_INVITATION_CODE, name: "示範邀請碼", usageLimit: 20, usedCount: seatsTaken }
		});

		await tx.role.createMany({ data: roles.map(role => ({ ...role, permissions: JSON.stringify(role.permissions) })) });
		await tx.user.createMany({
			data: accounts.map(({ account, name, access }) => ({
				id: userId(account),
				name,
				email: emailOf(account),
				emailVerified: true,
				createdAt: at(-10),
				updatedAt: at(-10),
				...access
			}))
		});

		for (const { id, account, daysAgo, status, diet, referralCode, usedCode } of registrations) {
			const createdAt = at(-daysAgo);
			const referrer = usedCode ? ownerOf(usedCode) : undefined;
			await tx.registration.create({
				data: {
					id,
					userId: userId(account),
					eventId: DEMO_EVENT_ID,
					ticketId: TICKETS.invited,
					invitationCodeId: INVITATION_CODE_ID,
					email: emailOf(account),
					formData: JSON.stringify({ [FIELDS.nickname]: account, [FIELDS.diet]: diet, [FIELDS.topics]: ["開放原始碼"] }),
					status,
					referredBy: referrer?.id,
					createdAt
				}
			});
			if (referralCode) {
				await tx.referral.create({ data: { id: `demo-referral-${referralCode.toLowerCase()}`, code: referralCode, registrationId: id, eventId: DEMO_EVENT_ID, createdAt } });
			}
			if (usedCode && status === "confirmed") {
				await tx.referralUsage.create({
					data: { id: `demo-usage-${account}`, referralId: `demo-referral-${usedCode.toLowerCase()}`, registrationId: id, eventId: DEMO_EVENT_ID, usedAt: createdAt }
				});
			}
		}
	});
}
