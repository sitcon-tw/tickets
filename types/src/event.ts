/**
 * Event types and schemas
 */

import { z } from "zod/v4";
import { LocalizedTextSchema } from "./common.js";
import { EventThemeIdSchema } from "./theme.js";

/**
 * Event entity
 */
export const EventSchema = z.object({
	id: z.string(),
	slug: z.string().nullable().optional(),
	name: LocalizedTextSchema,
	description: LocalizedTextSchema.nullable().optional(),
	plainDescription: LocalizedTextSchema.nullable().optional(),
	locationText: LocalizedTextSchema.nullable().optional(),
	mapLink: z.string().nullable().optional(),
	startDate: z.coerce.date(),
	endDate: z.coerce.date(),
	editDeadline: z.coerce.date().nullable().optional(),
	/** From this time on, signed-in users can get their referral code before tickets go on sale; null = only once tickets are on sale */
	preRegistrationStart: z.coerce.date().nullable().optional(),
	ogImage: z.string().nullable().optional(),
	favicon: z.string().nullable().optional(),
	landingPage: z.string().nullable().optional(),
	googleSheetsUrl: z.string().nullable().optional(),
	isActive: z.boolean(),
	hideEvent: z.boolean().optional(),
	useOpass: z.boolean().optional(),
	opassEventId: z.string().nullable().optional(),
	// Lenient on read: the stored id may belong to a theme that was removed from code (the frontend falls back to the default)
	theme: z.string().nullable().optional(),
	createdAt: z.coerce.date(),
	updatedAt: z.coerce.date()
});
export type Event = z.infer<typeof EventSchema>;

/**
 * Where an event is in its ticket sale. Only tickets anyone can take count; invited, hidden and inactive ones don't.
 * - upcoming: not on sale yet, and pre-registration has not started (or is not set)
 * - preRegistration: not on sale yet, but signed-in users can already get their referral code
 * - open: at least one ticket is on sale
 * - closed: tickets have been on sale, but none is right now
 */
export const EventSalePhaseSchema = z.enum(["upcoming", "preRegistration", "open", "closed"]);
export type EventSalePhase = z.infer<typeof EventSalePhaseSchema>;

/**
 * Public event page data. The sale fields are optional because frontend and backend are not deployed at the same time.
 */
export const PublicEventDetailSchema = EventSchema.extend({
	salePhase: EventSalePhaseSchema.optional(),
	/** When the next ticket goes on sale; null = no upcoming sale */
	saleOpensAt: z.coerce.date().nullable().optional()
});
export type PublicEventDetail = z.infer<typeof PublicEventDetailSchema>;

/**
 * Event list item (with aggregated data)
 */
export const EventListItemSchema = EventSchema.extend({
	ticketCount: z.number().int().min(0),
	registrationCount: z.number().int().min(0),
	hasAvailableTickets: z.boolean()
});
export type EventListItem = z.infer<typeof EventListItemSchema>;

/**
 * Public event list item (for public API - subset of fields)
 */
export const PublicEventListItemSchema = EventSchema.pick({
	id: true,
	slug: true,
	name: true,
	description: true,
	plainDescription: true,
	locationText: true,
	mapLink: true,
	startDate: true,
	endDate: true,
	ogImage: true,
	favicon: true,
	useOpass: true,
	opassEventId: true
}).extend({
	ticketCount: z.number().int().min(0),
	registrationCount: z.number().int().min(0),
	hasAvailableTickets: z.boolean()
});
export type PublicEventListItem = z.infer<typeof PublicEventListItemSchema>;

/**
 * URL-friendly event slug: lowercase letters, digits and single hyphens
 */
export const EventSlugSchema = z
	.string()
	.max(100)
	.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug may only contain lowercase letters, numbers and single hyphens");

/**
 * Event create request
 */
export const EventCreateRequestSchema = z.object({
	slug: EventSlugSchema.optional(),
	name: LocalizedTextSchema,
	description: LocalizedTextSchema.optional(),
	plainDescription: LocalizedTextSchema.optional(),
	startDate: z.coerce.date(),
	endDate: z.coerce.date(),
	// null = no deadline (z.coerce.date() alone would turn null into 1970-01-01)
	editDeadline: z.coerce.date().nullable().optional(),
	preRegistrationStart: z.coerce.date().nullable().optional(),
	locationText: LocalizedTextSchema.optional(),
	mapLink: z.string().optional(),
	ogImage: z.string().optional(),
	favicon: z.string().optional(),
	hideEvent: z.boolean().optional(),
	useOpass: z.boolean().optional(),
	opassEventId: z.string().nullable().optional(),
	theme: EventThemeIdSchema.nullable().optional()
});
export type EventCreateRequest = z.infer<typeof EventCreateRequestSchema>;

/**
 * Event update request
 */
export const EventUpdateRequestSchema = z.object({
	// null or "" clears the slug (the event then falls back to the last 6 characters of its id)
	slug: z
		.union([EventSlugSchema, z.literal("")])
		.nullable()
		.optional(),
	name: LocalizedTextSchema.optional(),
	description: LocalizedTextSchema.optional(),
	plainDescription: LocalizedTextSchema.optional(),
	startDate: z.coerce.date().optional(),
	endDate: z.coerce.date().optional(),
	editDeadline: z.coerce.date().nullable().optional(),
	// null clears it
	preRegistrationStart: z.coerce.date().nullable().optional(),
	locationText: LocalizedTextSchema.optional(),
	mapLink: z.string().optional(),
	ogImage: z.string().optional(),
	favicon: z.string().optional(),
	isActive: z.boolean().optional(),
	hideEvent: z.boolean().optional(),
	useOpass: z.boolean().optional(),
	opassEventId: z.string().nullable().optional(),
	// null clears the theme (back to the default look)
	theme: EventThemeIdSchema.nullable().optional()
});
export type EventUpdateRequest = z.infer<typeof EventUpdateRequestSchema>;

/**
 * Event statistics
 */
export const EventStatsSchema = z.object({
	eventName: LocalizedTextSchema,
	totalRegistrations: z.number().int().min(0),
	confirmedRegistrations: z.number().int().min(0),
	totalTickets: z.number().int().min(0),
	availableTickets: z.number().int().min(0),
	registrationRate: z.number().min(0).max(100)
});
export type EventStats = z.infer<typeof EventStatsSchema>;
