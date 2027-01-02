import prisma from "#config/database";
import type { Event, Prisma, Registration, Ticket } from "#prisma/generated/prisma/client";
import { tracer } from "#lib/tracing";
import { logger } from "#utils/logger";
import { toText } from "#utils/text";
import { SendEmailCommand, SESClient, type SESClientConfig } from "@aws-sdk/client-ses";
import { SpanStatusCode } from "@opentelemetry/api";
import { errorMessage } from "#utils/error";
import { parseJsonObject, safeJsonParse } from "#utils/json";
import { parseFormFieldOptions } from "#utils/form-fields";
import { getReferralStandings } from "#utils/referral";
import { referrerOf, referrerSelect } from "#utils/referrer";
import {
	optionValues,
	stripInlineMarkdown,
	TargetAudienceSchema,
	type CampaignResult,
	type EmailCampaignContent,
	type EmailRecipient,
	type EmailSender,
	type FormFieldOption,
	type TargetAudience
} from "@sitcontix/types";
import fs from "fs/promises";
import { MailtrapClient } from "mailtrap";
import path from "path";
import { fileURLToPath } from "url";
import { z } from "zod/v4";

/**
 * Recipient data used internally for campaign sending.
 */
interface CampaignRecipient {
	email: string;
	id: string;
	formData: string | null;
	event?: Event;
	ticket?: Ticket;
	userName?: string;
	userId?: string;
}

/** Extract a localized string from a JSON field (zh-Hant → en → first value). */
const getLocalizedValue = (field: Prisma.JsonValue | undefined, locale = "zh-Hant"): string => {
	if (!field) return "";
	if (typeof field === "string") return field;
	if (typeof field === "object" && !Array.isArray(field)) {
		return toText(field[locale] || field["en"] || field["zh-Hant"] || Object.values(field).find(Boolean) || "");
	}
	return toText(field);
};

const optionLabel = (option: FormFieldOption, locale: string): string | undefined => {
	if (typeof option === "string") return option;
	const label = "label" in option ? option.label : option;
	if (typeof label === "string") return label;
	return label[locale] || label["en"] || Object.values(label).find(Boolean);
};

const componentLogger = logger.child({ component: "email" });

/** Thrown when a campaign's stored recipient filter is not a valid target audience */
export class InvalidRecipientFilterError extends Error {
	constructor() {
		super("Invalid recipient filter");
		this.name = "InvalidRecipientFilterError";
	}
}

/**
 * Parse a campaign's stored recipient filter. A broken filter throws instead of falling back to "everyone",
 * so a corrupt row can never widen the audience.
 */
export const parseRecipientFilter = (recipientFilter: string | null): TargetAudience | null => {
	if (!recipientFilter) return null;
	const raw = safeJsonParse(recipientFilter, z.unknown(), undefined, "campaign recipient filter");
	const parsed = TargetAudienceSchema.safeParse(raw);
	if (!parsed.success) throw new InvalidRecipientFilterError();
	return parsed.data;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mailtrapClient: MailtrapClient | null = null;
let sesClient: SESClient | null = null;

// Check if AWS SES is configured
const isAwsSesConfigured = (): boolean => {
	return !!(process.env.AWS_SES_REGION && (process.env.AWS_ACCESS_KEY_ID || process.env.AWS_PROFILE));
};

// Check if Mailtrap is configured
const isMailtrapConfigured = (): boolean => {
	return !!process.env.MAILTRAP_TOKEN;
};

// Get email provider - AWS SES takes priority, no fallback if configured
const getEmailProvider = (): "aws-ses" | "mailtrap" => {
	if (isAwsSesConfigured()) {
		componentLogger.info("Using AWS SES as email provider");
		return "aws-ses";
	}
	if (isMailtrapConfigured()) {
		componentLogger.info("Using Mailtrap as email provider (AWS SES not configured)");
		return "mailtrap";
	}
	throw new Error("No email provider configured. Please configure AWS_SES_REGION or MAILTRAP_TOKEN");
};

async function getSesClient(): Promise<SESClient> {
	if (!sesClient) {
		const config: SESClientConfig = {
			region: process.env.AWS_SES_REGION || "us-east-1"
		};

		// Use explicit credentials if provided, otherwise will use AWS SDK default credential chain
		if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
			config.credentials = {
				accessKeyId: process.env.AWS_ACCESS_KEY_ID,
				secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
			};
		}

		sesClient = new SESClient(config);
	}
	return sesClient;
}

async function getMailtrapClient(): Promise<MailtrapClient> {
	if (!mailtrapClient) {
		mailtrapClient = new MailtrapClient({
			token: process.env.MAILTRAP_TOKEN!
		});
	}
	return mailtrapClient;
}

// Universal email sending function
// Note: Once a provider is selected (AWS SES or Mailtrap), it will NOT fallback to the other
// If AWS SES is configured, it will ONLY use AWS SES, even if sending fails
async function sendEmail(params: { to: string[]; subject: string; html: string; from?: EmailSender }): Promise<boolean> {
	const provider = getEmailProvider();
	const sender = params.from || {
		email: process.env.AWS_SES_FROM_EMAIL || process.env.MAILTRAP_SENDER_EMAIL || "noreply@sitcon.org",
		name: process.env.MAIL_FROM_NAME || "SITCONTIX"
	};

	if (provider === "aws-ses") {
		const client = await getSesClient();
		const command = new SendEmailCommand({
			Source: sender.name ? `${sender.name} <${sender.email}>` : sender.email,
			Destination: {
				ToAddresses: params.to
			},
			Message: {
				Subject: {
					Data: params.subject,
					Charset: "UTF-8"
				},
				Body: {
					Html: {
						Data: params.html,
						Charset: "UTF-8"
					}
				}
			}
		});

		await client.send(command);
		componentLogger.debug({ provider: "aws-ses", to: params.to.length }, "Email sent via AWS SES");
		return true;
	} else {
		// Mailtrap (only used if AWS SES is not configured)
		const client = await getMailtrapClient();
		const recipients: EmailRecipient[] = params.to.map(email => ({ email }));

		await client.send({
			from: sender,
			to: recipients,
			subject: params.subject,
			html: params.html
		});
		componentLogger.debug({ provider: "mailtrap", to: params.to.length }, "Email sent via Mailtrap");
		return true;
	}
}

export const sendMagicLink = async (email: string, magicLink: string): Promise<boolean> => {
	// Mask email for security (show only domain)
	const maskedEmail = email.includes("@") ? `***@${email.split("@")[1]}` : "***";
	const provider = getEmailProvider();

	const span = tracer.startSpan("email.send_magic_link", {
		attributes: {
			"email.recipient.masked": maskedEmail,
			"email.type": "magic_link",
			"email.provider": provider
		}
	});

	try {
		if (!email || typeof email !== "string" || !email.includes("@")) {
			throw new Error("Invalid email address");
		}
		if (!magicLink || typeof magicLink !== "string") {
			throw new Error("Invalid magic link");
		}

		const templatePath = path.join(__dirname, "../email-templates/magic-link.html");
		let template = await fs.readFile(templatePath, "utf-8");
		let html = template.replace(/\{\{magicLink\}\}/g, magicLink).replace(/\{\{email\}\}/g, email);

		span.addEvent(`${provider}.api.request`);

		await sendEmail({
			to: [email],
			subject: `【SITCONTIX】登入連結 Login Link`,
			html
		});

		span.setStatus({ code: SpanStatusCode.OK });

		componentLogger.info({ email, provider }, "Magic link email sent successfully");
		return true;
	} catch (error) {
		span.recordException(error as Error);
		span.setStatus({
			code: SpanStatusCode.ERROR,
			message: "Failed to send magic link email"
		});

		componentLogger.error(
			{
				error,
				email
			},
			"Email sending error"
		);
		throw new Error(`Failed to send magic link email: ${errorMessage(error)}`, { cause: error });
	} finally {
		span.end();
	}
};

export const sendRegistrationConfirmation = async (
	registration: Pick<Registration, "id" | "userId" | "email"> & { formData: string | Record<string, unknown> | null },
	event: Pick<Event, "id" | "name" | "startDate" | "locationText" | "mapLink" | "slug">,
	ticket: Pick<Ticket, "id" | "name">,
	ticketUrl: string
): Promise<boolean> => {
	// Mask email for security
	const maskedEmail = registration.email.includes("@") ? `***@${registration.email.split("@")[1]}` : "***";
	const provider = getEmailProvider();

	const span = tracer.startSpan("email.send_registration_confirmation", {
		attributes: {
			"email.recipient.masked": maskedEmail,
			"email.type": "registration_confirmation",
			"email.provider": provider,
			"event.id": event.id,
			"ticket.id": ticket.id,
			"registration.id": registration.id,
			"user.id": registration.userId
		}
	});

	try {
		const templatePath = path.join(__dirname, "../email-templates/registered.html");
		let template = await fs.readFile(templatePath, "utf-8");

		const formData = typeof registration.formData === "string" ? parseJsonObject(registration.formData, `confirmation email for ${registration.id}`) : (registration.formData ?? {});

		const formFields = await prisma.eventFormFields.findMany({
			where: { eventId: event.id },
			orderBy: { order: "asc" }
		});

		const fieldMap = new Map(formFields.map(field => [field.id, field]));

		const getLocalizedFieldName = (fieldId: string, locale: string = "zh-Hant"): string => {
			const field = fieldMap.get(fieldId);
			if (!field || !field.name) return fieldId;

			if (typeof field.name === "string") return stripInlineMarkdown(field.name) || fieldId;
			if (typeof field.name === "object" && !Array.isArray(field.name)) {
				return stripInlineMarkdown(toText(field.name[locale] || field.name["en"] || Object.values(field.name)[0] || fieldId)) || fieldId;
			}
			return fieldId;
		};

		const formatFieldValue = (fieldId: string, value: unknown, locale: string = "zh-Hant"): string => {
			const field = fieldMap.get(fieldId);
			if (!field) return toText(value);

			const options = parseFormFieldOptions(field.values);
			const localize = (answer: unknown): string => {
				const option = options.find(opt => optionValues(opt).some(optValue => optValue === answer));
				return (option && optionLabel(option, locale)) || toText(answer);
			};

			if (field.type === "checkbox" && Array.isArray(value)) {
				return value.map(localize).join(", ");
			}

			if (field.type === "select" || field.type === "radio") {
				return localize(value);
			}

			return toText(value);
		};

		let formDataRows = "";
		for (const [key, value] of Object.entries(formData)) {
			const localizedName = getLocalizedFieldName(key);
			const formattedValue = formatFieldValue(key, value);

			const shouldBreak = formattedValue.length > 50;

			if (shouldBreak) {
				formDataRows += `
					<tr>
						<td
							style="
								padding: 8px 0;
								background: linear-gradient(#6b7280, #6b7280);
								background-clip: text;
								-webkit-background-clip: text;
								-webkit-text-fill-color: transparent;
								color: #6b7280;
								font-weight: bold;
							"
						>
							${localizedName}：
						</td>
					</tr>
					<tr>
						<td style="padding: 8px 0" colspan="2">${formattedValue}</td>
					</tr>`;
			} else {
				formDataRows += `
					<tr>
						<td
							style="
								padding: 8px 0;
								background: linear-gradient(#6b7280, #6b7280);
								background-clip: text;
								-webkit-background-clip: text;
								-webkit-text-fill-color: transparent;
								color: #6b7280;
								font-weight: bold;
							"
						>
							${localizedName}：
						</td>
						<td style="padding: 8px 0">${formattedValue}</td>
					</tr>`;
			}
		}

		const eventDate = new Date(event.startDate).toLocaleDateString("zh-TW");

		const eventName = getLocalizedValue(event.name);
		const ticketName = getLocalizedValue(ticket.name);
		const eventLocationText = getLocalizedValue(event.locationText) || "";
		const eventLocationLink = event.mapLink;

		const eventLocation = eventLocationLink
			? `<a href="${eventLocationLink}" target="_blank" rel="noopener noreferrer" style="color: #3b82f6; text-decoration: underline;">${eventLocationText}</a>`
			: eventLocationText;

		const userName = await prisma.user
			.findUnique({
				where: { id: registration.userId },
				select: { name: true }
			})
			.then(user => user?.name || "");

		const frontendUrl = process.env.FRONTEND_URI || "http://localhost:3000";
		const eventSlugOrId = event.slug || event.id;
		const calendarIcsUrl = `${frontendUrl}/api/events/${eventSlugOrId}/calendar.ics`;
		const calendarGoogleUrl = `https://calendar.google.com/calendar/r?cid=webcal://${frontendUrl.replace(/^https?:\/\//, "")}/api/events/${eventSlugOrId}/calendar.ics`;
		let html = template
			.replace(/\{\{userName\}\}/g, userName)
			.replace(/\{\{eventName\}\}/g, eventName)
			.replace(/\{\{eventDate\}\}/g, eventDate)
			.replace(/\{\{eventLocation\}\}/g, eventLocation)
			.replace(/\{\{ticketName\}\}/g, ticketName)
			.replace(/\{\{ticketUrl\}\}/g, ticketUrl)
			.replace(/\{\{formDataRows\}\}/g, formDataRows)
			.replace(/\{\{email\}\}/g, registration.email)
			.replace(/\{\{calendarIcsUrl\}\}/g, calendarIcsUrl)
			.replace(/\{\{calendarGoogleUrl\}\}/g, calendarGoogleUrl);

		span.addEvent(`${provider}.api.request`);

		await sendEmail({
			to: [registration.email],
			subject: `【${eventName}】報名成功`,
			html
		});

		span.setStatus({ code: SpanStatusCode.OK });

		componentLogger.info({ email: registration.email, provider }, "Registration confirmation email sent successfully");
		return true;
	} catch (error) {
		span.recordException(error as Error);
		span.setStatus({
			code: SpanStatusCode.ERROR,
			message: "Failed to send registration confirmation email"
		});

		componentLogger.error({ error }, "Email sending error");
		throw new Error(`Failed to send registration confirmation email: ${errorMessage(error)}`, { cause: error });
	} finally {
		span.end();
	}
};

export const sendCancellationEmail = async (email: string, eventNameOrJson: Prisma.JsonValue, buttonUrl: string): Promise<boolean> => {
	// Mask email for security
	const maskedEmail = email.includes("@") ? `***@${email.split("@")[1]}` : "***";
	const provider = getEmailProvider();

	const span = tracer.startSpan("email.send_cancellation", {
		attributes: {
			"email.recipient.masked": maskedEmail,
			"email.type": "cancellation",
			"email.provider": provider
		}
	});

	try {
		if (!email || typeof email !== "string" || !email.includes("@")) {
			throw new Error("Invalid email address");
		}

		const eventName = getLocalizedValue(eventNameOrJson);

		const templatePath = path.join(__dirname, "../email-templates/canceled.html");
		let template = await fs.readFile(templatePath, "utf-8");
		let html = template
			.replace(/\{\{eventName\}\}/g, eventName)
			.replace(/\{\{buttonUrl\}\}/g, buttonUrl)
			.replace(/\{\{email\}\}/g, email);

		span.addEvent(`${provider}.api.request`);

		await sendEmail({
			to: [email],
			subject: `【SITCONTIX】你已取消報名`,
			html
		});

		span.setStatus({ code: SpanStatusCode.OK });

		componentLogger.info({ email, provider }, "Cancellation email sent successfully");
		return true;
	} catch (error) {
		span.recordException(error as Error);
		span.setStatus({
			code: SpanStatusCode.ERROR,
			message: "Failed to send cancellation email"
		});

		componentLogger.error({ error }, "Email sending error");
		throw new Error(`Failed to send cancellation email: ${errorMessage(error)}`, { cause: error });
	} finally {
		span.end();
	}
};

export const sendInvitationCode = async (
	email: string,
	code: string,
	eventNameOrJson: Prisma.JsonValue,
	ticketNameOrJson: Prisma.JsonValue,
	ticketUrl: string,
	validUntil: string,
	message?: string
): Promise<boolean> => {
	// Mask email for security
	const maskedEmail = email.includes("@") ? `***@${email.split("@")[1]}` : "***";
	const provider = getEmailProvider();

	const span = tracer.startSpan("email.send_invitation_code", {
		attributes: {
			"email.recipient.masked": maskedEmail,
			"email.type": "invitation_code",
			"email.provider": provider,
			"invitation_code.code": code
		}
	});

	try {
		if (!email || typeof email !== "string" || !email.includes("@")) {
			throw new Error("Invalid email address");
		}
		if (!code || typeof code !== "string") {
			throw new Error("Invalid invitation code");
		}

		const templatePath = path.join(__dirname, "../email-templates/invitation.html");
		let template = await fs.readFile(templatePath, "utf-8");

		const eventName = getLocalizedValue(eventNameOrJson);
		const ticketName = getLocalizedValue(ticketNameOrJson);

		let html = template
			.replace(/\{\{eventName\}\}/g, eventName)
			.replace(/\{\{invitationCode\}\}/g, code)
			.replace(/\{\{ticketName\}\}/g, ticketName)
			.replace(/\{\{ticketUrl\}\}/g, ticketUrl)
			.replace(/\{\{validUntil\}\}/g, validUntil)
			.replace(/\{\{message\}\}/g, message || "<p>感謝您！以下是您的邀請碼：</p>")
			.replace(/\{\{email\}\}/g, email);

		span.addEvent(`${provider}.api.request`);

		await sendEmail({
			to: [email],
			subject: `【${eventName}】活動邀請碼`,
			html
		});

		span.setStatus({ code: SpanStatusCode.OK });

		componentLogger.info({ email, provider }, "Invitation code email sent successfully");
		return true;
	} catch (error) {
		span.recordException(error as Error);
		span.setStatus({
			code: SpanStatusCode.ERROR,
			message: "Failed to send invitation code email"
		});

		componentLogger.error({ error }, "Email sending error");
		throw new Error(`Failed to send invitation code email: ${errorMessage(error)}`, { cause: error });
	} finally {
		span.end();
	}
};

/** Registrations matching `filters` (a campaign's parsed recipient filter), one per email address */
export const calculateRecipients = async (filters: TargetAudience | null): Promise<CampaignRecipient[]> => {
	const span = tracer.startSpan("email.calculate_recipients", {
		attributes: {
			"email.has_filters": filters !== null
		}
	});

	try {
		const where: Prisma.RegistrationWhereInput = {};

		if (filters?.eventIds && filters.eventIds.length > 0) {
			where.eventId = { in: filters.eventIds };
		}
		if (filters?.ticketIds && filters.ticketIds.length > 0) {
			where.ticketId = { in: filters.ticketIds };
		}
		if (filters?.registrationStatuses && filters.registrationStatuses.length > 0) {
			where.status = { in: filters.registrationStatuses };
		} else {
			where.status = "confirmed";
		}
		if (filters?.registeredAfter || filters?.registeredBefore) {
			where.createdAt = {
				...(filters.registeredAfter && { gte: filters.registeredAfter }),
				...(filters.registeredBefore && { lte: filters.registeredBefore })
			};
		}

		let registrations = await prisma.registration.findMany({
			where,
			include: {
				user: { select: { id: true, name: true, email: true, role: true } },
				event: true,
				ticket: true,
				referralUsage: { select: referrerSelect }
			}
		});

		if (filters?.emailDomains && filters.emailDomains.length > 0) {
			registrations = registrations.filter(r => filters.emailDomains!.includes(r.email.split("@")[1]));
		}
		if (filters?.roles && filters.roles.length > 0) {
			const roles = new Set<string>(filters.roles);
			registrations = registrations.filter(r => r.user && roles.has(r.user.role));
		}
		// Whether they registered with someone else's referral code
		if (filters?.hasReferrals !== undefined) {
			registrations = registrations.filter(r => (referrerOf(r) !== null) === filters.hasReferrals);
		}
		// Whether someone else registered with theirs. Having a code says nothing: everyone can get one.
		if (filters?.isReferrer !== undefined) {
			const referrers = new Set<string>();
			for (const eventId of new Set(registrations.map(r => r.eventId))) {
				for (const { userId, referralCount } of await getReferralStandings(eventId)) {
					if (referralCount > 0) referrers.add(`${eventId}:${userId}`);
				}
			}
			registrations = registrations.filter(r => referrers.has(`${r.eventId}:${r.userId}`) === filters.isReferrer);
		}

		const uniqueEmails = new Map<string, CampaignRecipient>();
		registrations.forEach(r => {
			if (!uniqueEmails.has(r.email)) {
				uniqueEmails.set(r.email, {
					email: r.email,
					id: r.id,
					formData: r.formData,
					event: r.event,
					ticket: r.ticket,
					userName: r.user?.name ?? undefined,
					userId: r.user?.id ?? undefined
				});
			}
		});

		const recipientCount = uniqueEmails.size;
		span.setAttribute("email.recipient_count", recipientCount);
		if (recipientCount > 0) {
			const firstRecipient = Array.from(uniqueEmails.values())[0];
			span.setAttribute("registration.id", firstRecipient.id);
		}
		span.setStatus({ code: SpanStatusCode.OK });

		return Array.from(uniqueEmails.values());
	} catch (error) {
		span.recordException(error as Error);
		span.setStatus({
			code: SpanStatusCode.ERROR,
			message: "Failed to calculate recipients"
		});

		componentLogger.error({ error }, "Error calculating recipients");
		throw error;
	} finally {
		span.end();
	}
};

const replaceTemplateVariables = (content: string, data: CampaignRecipient): string => {
	let result = content;

	const formData = parseJsonObject(data.formData, `campaign email for ${data.id}`);

	// User identity
	result = result.replace(/\{\{email\}\}/g, data.email ?? "");
	result = result.replace(/\{\{name\}\}/g, data.userName ?? "");

	// Event fields
	const eventName = getLocalizedValue(data.event?.name);
	const eventLocation = getLocalizedValue(data.event?.locationText);
	const eventDate = data.event?.startDate ? new Date(data.event.startDate).toLocaleDateString("zh-TW") : "";
	const eventEndDate = data.event?.endDate ? new Date(data.event.endDate).toLocaleDateString("zh-TW") : "";

	result = result.replace(/\{\{eventName\}\}/g, eventName);
	result = result.replace(/\{\{eventDate\}\}/g, eventDate);
	result = result.replace(/\{\{eventEndDate\}\}/g, eventEndDate);
	result = result.replace(/\{\{eventLocation\}\}/g, eventLocation);

	// Ticket fields
	const ticketName = getLocalizedValue(data.ticket?.name);
	const ticketPrice = data.ticket?.price != null ? (data.ticket.price === 0 ? "免費" : `NT$${data.ticket.price}`) : "";

	result = result.replace(/\{\{ticketName\}\}/g, ticketName);
	result = result.replace(/\{\{ticketPrice\}\}/g, ticketPrice);

	// Registration
	result = result.replace(/\{\{registrationId\}\}/g, data.id ?? "");

	// Dynamic form data: {{formData.fieldKey}}
	result = result.replace(/\{\{formData\.([^}]+)\}\}/g, (_match, key: string) => {
		const val = formData[key];
		if (val == null) return "";
		if (Array.isArray(val)) return val.join(", ");
		return toText(val);
	});

	return result;
};

export const getAvailableTemplates = async (): Promise<{ id: string; name: string; description: string; content: string }[]> => {
	const templateDir = path.join(__dirname, "../email-templates");
	const templateMeta: { id: string; name: string; description: string; content: string }[] = [];

	try {
		const files = await fs.readdir(templateDir);
		const htmlFiles = files.filter(f => f.endsWith(".html"));

		const builtinDescriptions: Record<string, { name: string; description: string }> = {
			"registered.html": { name: "Registration Confirmation", description: "Sent when a user registers for an event" },
			"magic-link.html": { name: "Magic Link Login", description: "Login link email" },
			"canceled.html": { name: "Registration Cancelled", description: "Sent when a registration is cancelled" },
			"invitation.html": { name: "Invitation Code", description: "Invitation code email" }
		};

		for (const file of htmlFiles) {
			const content = await fs.readFile(path.join(templateDir, file), "utf-8");
			const meta = builtinDescriptions[file];
			templateMeta.push({
				id: file.replace(".html", ""),
				name: meta?.name || file.replace(".html", ""),
				description: meta?.description || "",
				content
			});
		}
	} catch (error) {
		componentLogger.error({ error }, "Failed to read email templates directory");
	}

	return templateMeta;
};

/**
 * Generate a preview of a campaign email using a real sample registration.
 * Uses the same variable replacement logic as the actual send, so the preview is accurate.
 */
export const previewCampaignEmail = async (campaign: EmailCampaignContent): Promise<{ previewHtml: string; previewText: string }> => {
	const sampleRegistration = await prisma.registration.findFirst({
		include: {
			user: { select: { id: true, name: true } },
			event: true,
			ticket: true
		}
	});

	let previewHtml = campaign.content;

	if (sampleRegistration) {
		const sampleRecipient: CampaignRecipient = {
			email: sampleRegistration.email,
			id: sampleRegistration.id,
			formData: sampleRegistration.formData,
			event: sampleRegistration.event,
			ticket: sampleRegistration.ticket,
			userName: sampleRegistration.user?.name ?? "Sample User",
			userId: sampleRegistration.userId
		};
		previewHtml = replaceTemplateVariables(campaign.content, sampleRecipient);
	}

	const previewText = previewHtml.replace(/<[^>]*>/g, "");
	return { previewHtml, previewText };
};

const sendEmailWithRetry = async (params: { to: string[]; subject: string; html: string; from?: EmailSender }, maxRetries = 3): Promise<boolean> => {
	let lastError: Error | null = null;
	for (let attempt = 1; attempt <= maxRetries; attempt++) {
		try {
			return await sendEmail(params);
		} catch (error) {
			lastError = error instanceof Error ? error : new Error(String(error));
			componentLogger.warn({ attempt, maxRetries, to: params.to }, `Email send attempt ${attempt} failed, retrying...`);
			if (attempt < maxRetries) {
				await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
			}
		}
	}
	throw lastError;
};

export const sendCampaignEmail = async (
	campaign: EmailCampaignContent,
	recipients: CampaignRecipient[],
	onProgress?: (sentCount: number, failedCount: number) => Promise<void>
): Promise<CampaignResult> => {
	const provider = getEmailProvider();

	const span = tracer.startSpan("email.send_campaign", {
		attributes: {
			"email.type": "campaign",
			"email.provider": provider,
			"email.total_recipients": recipients.length,
			"email.campaign.subject": campaign.subject
		}
	});

	if (recipients.length > 0) {
		span.setAttribute("registration.id", recipients[0].id);
	}

	try {
		let sentCount = 0;
		let failedCount = 0;

		const batchSize = 10;
		for (let i = 0; i < recipients.length; i += batchSize) {
			const batch = recipients.slice(i, i + batchSize);

			span.addEvent("campaign.batch.start", {
				"batch.index": Math.floor(i / batchSize),
				"batch.size": batch.length
			});

			const results = await Promise.all(
				batch.map(async recipient => {
					try {
						const personalizedContent = replaceTemplateVariables(campaign.content, recipient);
						await sendEmailWithRetry({
							to: [recipient.email],
							subject: campaign.subject,
							html: personalizedContent
						});
						return { success: true, email: recipient.email };
					} catch (error) {
						componentLogger.error({ error, email: recipient.email }, "Failed to send email to recipient after retries");
						return { success: false, email: recipient.email, error: errorMessage(error) };
					}
				})
			);

			for (const r of results) {
				if (r.success) sentCount++;
				else failedCount++;
			}

			span.addEvent("campaign.batch.complete", {
				"batch.index": Math.floor(i / batchSize),
				"batch.sent": sentCount,
				"batch.failed": failedCount
			});

			// Report progress after each batch
			if (onProgress) {
				try {
					await onProgress(sentCount, failedCount);
				} catch {
					// Progress updates are best-effort; don't fail the campaign
				}
			}

			if (i + batchSize < recipients.length) {
				await new Promise(resolve => setTimeout(resolve, 500));
			}
		}

		span.setAttribute("email.sent_count", sentCount);
		span.setAttribute("email.failed_count", failedCount);
		span.setStatus({ code: SpanStatusCode.OK });

		return {
			success: true,
			sentCount,
			failedCount,
			totalRecipients: recipients.length
		};
	} catch (error) {
		span.recordException(error as Error);
		span.setStatus({
			code: SpanStatusCode.ERROR,
			message: "Failed to send campaign email"
		});

		componentLogger.error({ error }, "Campaign email sending error");
		throw error;
	} finally {
		span.end();
	}
};
