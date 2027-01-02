/**
 * Referral types and schemas
 */

import { z } from "zod/v4";
import { LocalizedTextSchema, RegistrationStatusSchema } from "./common.js";

/**
 * Referral entity: a person's referral code for an event
 */
export const ReferralSchema = z.object({
	id: z.string(),
	code: z.string(),
	userId: z.string().nullable().optional(),
	/** The owner's registration, if any: codes exist before the owner has a ticket */
	registrationId: z.string().nullable(),
	eventId: z.string(),
	isActive: z.boolean(),
	createdAt: z.coerce.date(),
	updatedAt: z.coerce.date()
});
export type Referral = z.infer<typeof ReferralSchema>;

/**
 * Referral link response
 */
export const ReferralLinkSchema = z.object({
	id: z.string(),
	referralLink: z.url(),
	referralCode: z.string(),
	eventId: z.string()
});
export type ReferralLink = z.infer<typeof ReferralLinkSchema>;

/**
 * Referral validation request
 */
export const ReferralValidateRequestSchema = z.object({
	code: z.string().min(1),
	eventId: z.string()
});
export type ReferralValidateRequest = z.infer<typeof ReferralValidateRequestSchema>;

/**
 * Referral validation response
 */
export const ReferralValidationSchema = z.object({
	isValid: z.boolean(),
	referrerName: z.string().nullable().optional(),
	/** The code belongs to the signed-in user, who cannot use it themselves */
	isOwnCode: z.boolean().optional()
});
export type ReferralValidation = z.infer<typeof ReferralValidationSchema>;

/**
 * The signed-in user's own referral code for an event.
 * `available` is false until pre-registration or the ticket sale starts; code and link are null then.
 */
export const MyReferralSchema = z.object({
	available: z.boolean(),
	/** Whether the user has a confirmed registration; without one they are left out of the ranking and the draw */
	hasTicket: z.boolean(),
	referralCode: z.string().nullable(),
	referralLink: z.url().nullable()
});
export type MyReferral = z.infer<typeof MyReferralSchema>;

/**
 * Who registered with the signed-in user's referral codes
 */
export const MyReferralStatsSchema = z.object({
	hasTicket: z.boolean(),
	totalReferrals: z.number().int().min(0),
	successfulReferrals: z.number().int().min(0),
	referralList: z.array(
		z.object({
			/** Referral usage id. Registration ids must never be shown to other people. */
			id: z.string(),
			status: RegistrationStatusSchema,
			ticketName: LocalizedTextSchema,
			registeredAt: z.coerce.date(),
			email: z.string() // Masked email (e.g., "ab***@domain.com"), not a valid email format
		})
	)
});
export type MyReferralStats = z.infer<typeof MyReferralStatsSchema>;

/**
 * The referral code saved on the signed-in user's account for an event (both null when there is none)
 */
export const ReferralSourceSchema = z.object({
	referralCode: z.string().nullable(),
	referrerName: z.string().nullable()
});
export type ReferralSource = z.infer<typeof ReferralSourceSchema>;

export const ReferralSourceUpdateRequestSchema = z.object({
	code: z.string().trim().min(1).max(32)
});
export type ReferralSourceUpdateRequest = z.infer<typeof ReferralSourceUpdateRequestSchema>;

/**
 * Referral usage entity
 */
export const ReferralUsageSchema = z.object({
	id: z.string(),
	referralId: z.string(),
	registrationId: z.string(),
	eventId: z.string(),
	usedAt: z.coerce.date()
});
export type ReferralUsage = z.infer<typeof ReferralUsageSchema>;

/**
 * Referral tree node (recursive structure)
 */
export interface ReferralTreeNode {
	id: string;
	email: string;
	name: string;
	referralCode?: string;
	createdAt: Date;
	children: ReferralTreeNode[];
}
export const ReferralTreeNodeSchema: z.ZodType<ReferralTreeNode> = z.lazy(() =>
	z.object({
		id: z.string(),
		email: z.string(),
		name: z.string(),
		referralCode: z.string().optional(),
		createdAt: z.coerce.date(),
		children: z.array(ReferralTreeNodeSchema)
	})
);

/**
 * Public referral ranking item
 */
export const PublicReferralRankingItemSchema = z.object({
	rank: z.number().int(),
	censoredName: z.string(),
	referralCount: z.number().int(),
	isCurrentUser: z.boolean()
});
export type PublicReferralRankingItem = z.infer<typeof PublicReferralRankingItemSchema>;

/**
 * Public referral ranking response data
 */
export const PublicReferralRankingDataSchema = z.object({
	rankings: z.array(PublicReferralRankingItemSchema),
	currentUserRank: z.number().int().nullable(),
	/** Also set when the current user has no ticket and therefore no rank */
	currentUserReferralCount: z.number().int().nullable(),
	/** null = not signed in */
	currentUserHasTicket: z.boolean().nullable().optional(),
	totalParticipants: z.number().int()
});
export type PublicReferralRankingData = z.infer<typeof PublicReferralRankingDataSchema>;

/**
 * A referrer as staff see them: one entry per person, even when they have several codes
 */
export const AdminReferrerSchema = z.object({
	/** Id of the code below */
	id: z.string(),
	userId: z.string(),
	code: z.string(),
	email: z.string(),
	name: z.string(),
	referralCount: z.number().int().min(0),
	/** When the code was created */
	createdAt: z.coerce.date()
});
export type AdminReferrer = z.infer<typeof AdminReferrerSchema>;

/**
 * A referrer with their place in a ranking or a draw
 */
export const AdminRankedReferrerSchema = AdminReferrerSchema.extend({
	rank: z.number().int().min(1)
});
export type AdminRankedReferrer = z.infer<typeof AdminRankedReferrerSchema>;

/**
 * Draw among the referrers of an event. The same seed and list of referrers always give the same result.
 */
export const ReferralDrawRequestSchema = z.object({
	eventId: z.string().min(1),
	minReferrals: z.coerce.number().int().min(1).default(1),
	drawCount: z.coerce.number().int().min(1).default(1),
	/** Any text; generated when left out */
	seed: z.string().min(1).max(200).optional()
});
export type ReferralDrawRequest = z.infer<typeof ReferralDrawRequestSchema>;

export const ReferralDrawResultSchema = z.object({
	drawResults: z.array(AdminRankedReferrerSchema),
	drawCount: z.number().int().min(0),
	eligibleCount: z.number().int().min(0),
	/** The seed that was used */
	seed: z.string()
});
export type ReferralDrawResult = z.infer<typeof ReferralDrawResultSchema>;
