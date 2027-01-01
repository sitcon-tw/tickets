/**
 * Webhook service for SITCONTIX
 * Handles webhook dispatching, retries, and auto-disable logic
 */

import prisma from "#config/database";
import type { Prisma, WebhookDelivery as WebhookDeliveryRecord } from "#prisma/generated/prisma/client";
import { errorMessage } from "#utils/error";
import { parseJsonObject } from "#utils/json";
import { logger } from "#utils/logger";
import {
	LocalizedTextSchema,
	RegistrationStatusSchema,
	WebhookPayloadSchema,
	type LocalizedText,
	type WebhookAttendee,
	type WebhookEventInfo,
	type WebhookEventType,
	type WebhookNotification,
	type WebhookPayload,
	type WebhookRegistrationCancelledNotification,
	type WebhookRegistrationConfirmedNotification,
	type WebhookResendResponse,
	type WebhookTestResponse,
	type WebhookTicketInfo
} from "@sitcontix/types";

import crypto from "crypto";
import dns from "dns";

const componentLogger = logger.child({ component: "webhook" });

// Force IPv4-first DNS resolution to avoid IPv6 connectivity issues in containers
dns.setDefaultResultOrder("ipv4first");

const MAX_RETRIES = 3;
const RETRY_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const OBSERVATION_PERIOD_MS = 20 * 60 * 1000; // 20 minutes
const MAX_CONSECUTIVE_FAILURE_PERIODS = 3; // Auto-disable after 3 consecutive 20-min failure periods
const REQUEST_TIMEOUT_MS = 30 * 1000; // 30 seconds timeout
const MAX_RESPONSE_BODY_LENGTH = 1000; // Truncate response body
const RESEND_BATCH_SIZE = 10; // Registrations sent in parallel per resend request

/**
 * Test webhook endpoint connectivity
 */
export async function testWebhookEndpoint(url: string, authHeaderName?: string, authHeaderValue?: string): Promise<WebhookTestResponse> {
	const testCreatedAt = new Date().toISOString();
	const testRegistrationId = "test-registration-123";
	const testToken = crypto.randomBytes(32).toString("hex");

	const testPayload: WebhookPayload = {
		notifications: [
			{
				type: "registration_confirmed",
				event: {
					name: { en: "Test Event", "zh-Hant": "測試活動" },
					slug: "test-event"
				},
				registration: {
					id: testRegistrationId,
					status: "confirmed",
					created_at: testCreatedAt,
					email: "test@example.com",
					token: testToken
				},
				ticket: {
					price: 1000,
					name: { en: "General Admission", "zh-Hant": "一般票" },
					id: "test-ticket-12",
					attendee: {
						name: "Test User",
						email: "test@example.com"
					}
				},
				formData: {
					name: "Test User",
					email: "test@example.com"
				}
			},
			{
				type: "registration_cancelled",
				event: {
					name: { en: "Test Event", "zh-Hant": "測試活動" },
					slug: "test-event"
				},
				registration: {
					id: testRegistrationId,
					status: "cancelled",
					cancelled_at: new Date().toISOString(),
					token: testToken
				}
			}
		]
	};

	try {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			"User-Agent": "SITCONTIX-Webhook/1.0"
		};

		if (authHeaderName && authHeaderValue) {
			headers[authHeaderName] = authHeaderValue;
		}

		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

		const response = await fetch(url, {
			method: "POST",
			headers,
			body: JSON.stringify(testPayload),
			signal: controller.signal
		});

		clearTimeout(timeoutId);

		const responseBody = await response.text();
		const truncatedBody = responseBody.length > MAX_RESPONSE_BODY_LENGTH ? responseBody.substring(0, MAX_RESPONSE_BODY_LENGTH) + "..." : responseBody;

		return {
			success: response.status === 200,
			statusCode: response.status,
			responseBody: truncatedBody,
			errorMessage: response.status !== 200 ? `HTTP ${response.status}: ${response.statusText}` : undefined
		};
	} catch (error) {
		const message = errorMessage(error);
		return {
			success: false,
			errorMessage: message.includes("abort") ? "Request timeout" : message
		};
	}
}

/** Stored localized names are Prisma Json; anything that is not a locale → text record becomes `{}` */
const toLocalizedText = (value: Prisma.JsonValue): LocalizedText => {
	const parsed = LocalizedTextSchema.safeParse(value);
	return parsed.success ? parsed.data : {};
};

/** Parse a stored webhook payload so a corrupt row is skipped instead of sent */
const parseStoredPayload = (delivery: { id: string; payload: string }): WebhookPayload | null => {
	let raw: unknown;
	try {
		raw = JSON.parse(delivery.payload);
	} catch {
		raw = undefined;
	}
	const parsed = WebhookPayloadSchema.safeParse(raw);
	if (!parsed.success) {
		componentLogger.error({ deliveryId: delivery.id, issues: parsed.error.issues }, "Stored webhook payload is invalid, skipping retry");
		return null;
	}
	return parsed.data;
};

/**
 * Build webhook notification for registration confirmed
 */
export function buildRegistrationConfirmedNotification(
	event: { name: Prisma.JsonValue; slug: string | null },
	registration: { id: string; status: string; createdAt: Date; email: string; formData: string | null; checkInToken: string },
	ticket: { id: string; name: Prisma.JsonValue; price: number }
): WebhookRegistrationConfirmedNotification {
	const formData = parseJsonObject(registration.formData, "webhook formData");

	const attendee: WebhookAttendee = {
		name: typeof formData.name === "string" && formData.name ? formData.name : undefined,
		email: registration.email
	};

	const ticketInfo: WebhookTicketInfo = {
		price: ticket.price,
		name: toLocalizedText(ticket.name),
		id: ticket.id,
		attendee
	};

	const eventInfo: WebhookEventInfo = {
		name: toLocalizedText(event.name),
		slug: event.slug
	};

	const createdAtIso = registration.createdAt.toISOString();

	return {
		type: "registration_confirmed",
		event: eventInfo,
		registration: {
			id: registration.id,
			// This notification is only sent for confirmed registrations
			status: RegistrationStatusSchema.catch("confirmed").parse(registration.status),
			created_at: createdAtIso,
			email: registration.email,
			token: registration.checkInToken
		},
		ticket: ticketInfo,
		formData
	};
}

/**
 * Build webhook notification for registration cancelled
 */
export function buildRegistrationCancelledNotification(
	event: { name: Prisma.JsonValue; slug: string | null },
	registration: { id: string; updatedAt: Date; checkInToken: string }
): WebhookRegistrationCancelledNotification {
	const eventInfo: WebhookEventInfo = {
		name: toLocalizedText(event.name),
		slug: event.slug
	};

	return {
		type: "registration_cancelled",
		event: eventInfo,
		registration: {
			id: registration.id,
			status: "cancelled",
			cancelled_at: registration.updatedAt.toISOString(),
			token: registration.checkInToken
		}
	};
}

/**
 * Send webhook notification
 */
async function sendWebhookRequest(
	url: string,
	payload: WebhookPayload,
	authHeaderName?: string | null,
	authHeaderValue?: string | null
): Promise<{ success: boolean; statusCode?: number; responseBody?: string; errorMessage?: string }> {
	try {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			"User-Agent": "SITCONTIX-Webhook/1.0"
		};

		if (authHeaderName && authHeaderValue) {
			headers[authHeaderName] = authHeaderValue;
		}

		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

		const response = await fetch(url, {
			method: "POST",
			headers,
			body: JSON.stringify(payload),
			signal: controller.signal
		});

		clearTimeout(timeoutId);

		const responseBody = await response.text();
		const truncatedBody = responseBody.length > MAX_RESPONSE_BODY_LENGTH ? responseBody.substring(0, MAX_RESPONSE_BODY_LENGTH) + "..." : responseBody;

		return {
			success: response.status === 200,
			statusCode: response.status,
			responseBody: truncatedBody,
			errorMessage: response.status !== 200 ? `HTTP ${response.status}: ${response.statusText}` : undefined
		};
	} catch (error) {
		const message = errorMessage(error);
		return {
			success: false,
			errorMessage: message.includes("abort") ? "Request timeout" : message
		};
	}
}

/**
 * Dispatch webhook for an event
 * This is the main entry point for sending webhooks
 * @returns whether the endpoint accepted the notification (false when nothing was sent)
 */
export async function dispatchWebhook(eventId: string, eventType: WebhookEventType, notification: WebhookNotification): Promise<boolean> {
	try {
		// Find webhook endpoint for this event
		const webhook = await prisma.webhookEndpoint.findUnique({
			where: { eventId }
		});

		// No webhook configured or not active
		if (!webhook || !webhook.isActive) {
			return false;
		}

		// Check if this event type is subscribed
		if (!webhook.eventTypes.includes(eventType)) {
			return false;
		}

		const payload: WebhookPayload = {
			notifications: [notification]
		};

		// Create delivery record
		const delivery = await prisma.webhookDelivery.create({
			data: {
				webhookId: webhook.id,
				eventType,
				payload: JSON.stringify(payload),
				status: "pending"
			}
		});

		// Send the webhook
		const result = await sendWebhookRequest(webhook.url, payload, webhook.authHeaderName, webhook.authHeaderValue);

		if (result.success) {
			// Success - update delivery and reset failure tracking
			await prisma.$transaction([
				prisma.webhookDelivery.update({
					where: { id: delivery.id },
					data: {
						status: "success",
						statusCode: result.statusCode,
						responseBody: result.responseBody
					}
				}),
				// Reset failure tracking on success
				prisma.webhookEndpoint.update({
					where: { id: webhook.id },
					data: {
						consecutiveFailurePeriods: 0,
						lastFailureAt: null
					}
				})
			]);
		} else {
			// Failure - schedule retry
			const nextRetryAt = new Date(Date.now() + RETRY_INTERVAL_MS);

			await prisma.webhookDelivery.update({
				where: { id: delivery.id },
				data: {
					status: "failed",
					statusCode: result.statusCode,
					responseBody: result.responseBody,
					errorMessage: result.errorMessage,
					retryCount: 0,
					nextRetryAt
				}
			});

			// Update failure tracking for auto-disable
			await updateFailureTracking(webhook.id);
		}

		return result.success;
	} catch (error) {
		componentLogger.error({ error }, "Error dispatching webhook");
		return false;
	}
}

/**
 * Send registration_confirmed again for one batch of an event's confirmed registrations,
 * e.g. after the receiving system was switched to a new OPass event.
 * Each batch is read right before sending, so registrations cancelled meanwhile are left out.
 */
export async function resendConfirmedRegistrations(eventId: string, cursor?: string): Promise<WebhookResendResponse> {
	const where = { eventId, status: "confirmed" };

	const [total, rows] = await Promise.all([
		prisma.registration.count({ where }),
		prisma.registration.findMany({
			where: { ...where, ...(cursor && { id: { gt: cursor } }) },
			include: {
				event: { select: { name: true, slug: true } },
				ticket: { select: { id: true, name: true, price: true } }
			},
			orderBy: { id: "asc" },
			take: RESEND_BATCH_SIZE + 1
		})
	]);

	const batch = rows.slice(0, RESEND_BATCH_SIZE);
	const results = await Promise.all(
		batch.map(registration => dispatchWebhook(eventId, "registration_confirmed", buildRegistrationConfirmedNotification(registration.event, registration, registration.ticket)))
	);
	const sent = results.filter(Boolean).length;

	return {
		sent,
		failed: batch.length - sent,
		total,
		nextCursor: rows.length > RESEND_BATCH_SIZE ? (batch.at(-1)?.id ?? null) : null
	};
}

/**
 * Update failure tracking for auto-disable mechanism
 */
async function updateFailureTracking(webhookId: string): Promise<void> {
	const webhook = await prisma.webhookEndpoint.findUnique({
		where: { id: webhookId }
	});

	if (!webhook) return;

	const now = new Date();

	if (!webhook.lastFailureAt) {
		// First failure - start observation period
		await prisma.webhookEndpoint.update({
			where: { id: webhookId },
			data: { lastFailureAt: now }
		});
	} else {
		const timeSinceLastFailure = now.getTime() - webhook.lastFailureAt.getTime();

		if (timeSinceLastFailure >= OBSERVATION_PERIOD_MS) {
			// Observation period ended with all failures - increment counter
			const newFailurePeriods = webhook.consecutiveFailurePeriods + 1;

			if (newFailurePeriods >= MAX_CONSECUTIVE_FAILURE_PERIODS) {
				// Auto-disable webhook
				await prisma.webhookEndpoint.update({
					where: { id: webhookId },
					data: {
						isActive: false,
						consecutiveFailurePeriods: newFailurePeriods,
						lastFailureAt: now
					}
				});
				componentLogger.info({ webhookId, newFailurePeriods }, "Webhook auto-disabled after consecutive failure periods");
			} else {
				// Start new observation period
				await prisma.webhookEndpoint.update({
					where: { id: webhookId },
					data: {
						consecutiveFailurePeriods: newFailurePeriods,
						lastFailureAt: now
					}
				});
			}
		}
		// If still within observation period, do nothing (wait for period to end)
	}
}

/**
 * Process pending webhook retries
 * This should be called periodically (e.g., every minute via cron job)
 */
export async function processWebhookRetries(): Promise<void> {
	const now = new Date();

	// Find deliveries that need retry
	const pendingRetries = await prisma.webhookDelivery.findMany({
		where: {
			status: "failed",
			retryCount: { lt: MAX_RETRIES },
			nextRetryAt: { lte: now }
		},
		include: {
			webhook: true
		}
	});

	for (const delivery of pendingRetries) {
		// Skip if webhook is no longer active
		if (!delivery.webhook.isActive) {
			continue;
		}

		const payload = parseStoredPayload(delivery);
		if (!payload) {
			// Stop retrying a payload that can never be sent
			await prisma.webhookDelivery.update({
				where: { id: delivery.id },
				data: { retryCount: MAX_RETRIES, nextRetryAt: null, errorMessage: "Invalid stored payload" }
			});
			continue;
		}

		const result = await sendWebhookRequest(delivery.webhook.url, payload, delivery.webhook.authHeaderName, delivery.webhook.authHeaderValue);

		if (result.success) {
			// Retry succeeded
			await prisma.$transaction([
				prisma.webhookDelivery.update({
					where: { id: delivery.id },
					data: {
						status: "success",
						statusCode: result.statusCode,
						responseBody: result.responseBody,
						errorMessage: null,
						nextRetryAt: null
					}
				}),
				// Reset failure tracking on success
				prisma.webhookEndpoint.update({
					where: { id: delivery.webhookId },
					data: {
						consecutiveFailurePeriods: 0,
						lastFailureAt: null
					}
				})
			]);
		} else {
			// Retry failed
			const newRetryCount = delivery.retryCount + 1;

			if (newRetryCount >= MAX_RETRIES) {
				// Max retries reached - mark as permanently failed
				await prisma.webhookDelivery.update({
					where: { id: delivery.id },
					data: {
						status: "failed",
						statusCode: result.statusCode,
						responseBody: result.responseBody,
						errorMessage: result.errorMessage,
						retryCount: newRetryCount,
						nextRetryAt: null
					}
				});

				// Update failure tracking
				await updateFailureTracking(delivery.webhookId);
			} else {
				// Schedule next retry
				const nextRetryAt = new Date(Date.now() + RETRY_INTERVAL_MS);

				await prisma.webhookDelivery.update({
					where: { id: delivery.id },
					data: {
						statusCode: result.statusCode,
						responseBody: result.responseBody,
						errorMessage: result.errorMessage,
						retryCount: newRetryCount,
						nextRetryAt
					}
				});
			}
		}
	}
}

/**
 * Get failed webhook deliveries for an event
 */
export async function getFailedDeliveries(eventId: string, page: number = 1, limit: number = 20): Promise<{ deliveries: WebhookDeliveryRecord[]; total: number }> {
	const webhook = await prisma.webhookEndpoint.findUnique({
		where: { eventId }
	});

	if (!webhook) {
		return { deliveries: [], total: 0 };
	}

	const [deliveries, total] = await Promise.all([
		prisma.webhookDelivery.findMany({
			where: {
				webhookId: webhook.id,
				status: "failed",
				retryCount: { gte: MAX_RETRIES } // Only permanently failed
			},
			orderBy: { createdAt: "desc" },
			skip: (page - 1) * limit,
			take: limit
		}),
		prisma.webhookDelivery.count({
			where: {
				webhookId: webhook.id,
				status: "failed",
				retryCount: { gte: MAX_RETRIES }
			}
		})
	]);

	return { deliveries, total };
}

/**
 * Manually retry a failed delivery
 */
export async function retryFailedDelivery(deliveryId: string, eventId?: string): Promise<boolean> {
	const delivery = await prisma.webhookDelivery.findUnique({
		where: { id: deliveryId },
		include: { webhook: true }
	});

	if (!delivery || delivery.status !== "failed") {
		return false;
	}

	if (eventId && delivery.webhook.eventId !== eventId) {
		return false;
	}

	if (!delivery.webhook.isActive) {
		return false;
	}

	const payload = parseStoredPayload(delivery);
	if (!payload) {
		return false;
	}
	const result = await sendWebhookRequest(delivery.webhook.url, payload, delivery.webhook.authHeaderName, delivery.webhook.authHeaderValue);

	if (result.success) {
		await prisma.$transaction([
			prisma.webhookDelivery.update({
				where: { id: delivery.id },
				data: {
					status: "success",
					statusCode: result.statusCode,
					responseBody: result.responseBody,
					errorMessage: null,
					nextRetryAt: null
				}
			}),
			prisma.webhookEndpoint.update({
				where: { id: delivery.webhookId },
				data: {
					consecutiveFailurePeriods: 0,
					lastFailureAt: null
				}
			})
		]);
		return true;
	}

	await prisma.webhookDelivery.update({
		where: { id: delivery.id },
		data: {
			statusCode: result.statusCode,
			responseBody: result.responseBody,
			errorMessage: result.errorMessage
		}
	});

	return false;
}
