// SCHEMA DEFINITIONS (Zod)
// ============================================================================

import {
	AdminEmailCampaignSchema,
	AdminRankedReferrerSchema,
	AdminReferrerSchema,
	AdminRegistrationSchema,
	ApiErrorSchema,
	ApiResponseSchema,
	AttendeeRegistrationUpdateRequestSchema,
	CheckInAttendeeSchema,
	CheckInResultSchema,
	CheckInUpdateRequestSchema,
	EmailCampaignCreateRequestSchema,
	EmailCampaignSendRequestSchema,
	EmailCampaignStatusResponseSchema,
	EmailCampaignStatusSchema,
	EmailCampaignUpdateRequestSchema,
	EventDashboardDataSchema,
	EventCreateRequestSchema,
	EventFormFieldCreateRequestSchema,
	// Form field schemas
	EventFormFieldSchema,
	EventFormFieldUpdateRequestSchema,
	// Event schemas
	EventSchema,
	EventStatsSchema,
	EventUpdateRequestSchema,
	GoogleSheetsSettingsSchema,
	InvitationCodeBulkCreateRequestSchema,
	InvitationCodeCreateRequestSchema,
	InvitationCodeSendEmailRequestSchema,
	InvitationCodeInfoSchema,
	// Invitation code schemas
	InvitationCodeSchema,
	InvitationCodeUpdateRequestSchema,
	InvitationCodeVerificationSchema,
	InvitationCodeVerifyRequestSchema,
	LocalizedTextSchema,
	MyReferralSchema,
	MyReferralStatsSchema,
	PaginatedResponseSchema,
	// Public schemas
	PublicEventDetailSchema,
	PublicEventFormFieldSchema,
	PublicEventListItemSchema,
	PublicTicketDetailSchema,
	PublicTicketListItemSchema,
	// Referral schemas
	ReferralDrawRequestSchema,
	ReferralDrawResultSchema,
	ReferralSchema,
	ReferralSourceSchema,
	ReferralSourceUpdateRequestSchema,
	ReferralTreeNodeSchema,
	ReferralUsageSchema,
	ReferralValidateRequestSchema,
	ReferralValidationSchema,
	RegistrationCreateRequestSchema,
	RegistrationHoldRequestSchema,
	RegistrationHoldSchema,
	// Registration schemas
	RegistrationSchema,
	RegistrationStatsSchema,
	RoleCreateRequestSchema,
	RoleSchema,
	RoleUpdateRequestSchema,
	RegistrationStatusSchema,
	RegistrationUpdateRequestSchema,
	// SMS schemas
	SendVerificationRequestSchema,
	// Sponsor schemas
	PublicSponsorsDataSchema,
	SponsorCreateRequestSchema,
	SponsorDailyStatSchema,
	SponsorReorderRequestSchema,
	SponsorSchema,
	SponsorSectionTitlesSchema,
	SponsorTrackRequestSchema,
	SponsorUpdateRequestSchema,
	SponsorWithStatsSchema,
	// Site settings schemas
	SiteSettingsSchema,
	SiteSettingsUpdateRequestSchema,
	// Email campaign schemas
	TargetAudienceSchema,
	TicketAnalyticsSchema,
	TicketCreateRequestSchema,
	// Ticket schemas
	TicketSchema,
	TicketUpdateRequestSchema,
	UserRegistrationListItemSchema,
	UserRoleSchema,
	// User schemas
	UserSchema,
	// Validation schemas
	ValidationErrorSchema,
	VerifyCodeRequestSchema,
	// Webhook schemas
	WebhookDeliverySchema,
	WebhookEndpointCreateRequestSchema,
	WebhookEndpointSchema,
	WebhookEndpointUpdateRequestSchema,
	WebhookResendRequestSchema,
	WebhookResendResponseSchema,
	WebhookTestRequestSchema,
	WebhookTestResponseSchema
} from "@sitcontix/types";
import { z } from "zod/v4";

// ----------------------------------------------------------------------------
// Common Schemas
// ----------------------------------------------------------------------------

export const IdParamSchema = z.object({
	id: z.string().describe("資源 ID")
});

export const PaginationQuerySchemaExtended = z.object({
	page: z.coerce.number().int().min(1).default(1).describe("頁數"),
	limit: z.coerce.number().int().min(1).max(100).default(10).describe("每頁項目數")
});

export const SuccessResponseSchema = z.object({
	success: z.literal(true),
	message: z.string().describe("回應訊息"),
	data: z.null().optional().describe("回應資料")
});

export const ErrorResponseSchema = ApiErrorSchema;

/**
 * Boolean querystring flag. Only "true"/"false" (and the usual 1/0, yes/no, on/off spellings) are accepted;
 * `z.coerce.boolean()` would turn the string "false" into true.
 */
export const QueryBooleanSchema = z.stringbool();

// ----------------------------------------------------------------------------
// Email Campaign Schemas
// ----------------------------------------------------------------------------

export const CampaignIdParamSchema = z.object({
	campaignId: z.string().describe("郵件任務 ID")
});

export const EmailCampaignListQuerySchema = z.object({
	status: EmailCampaignStatusSchema.optional().describe("篩選任務狀態"),
	eventId: z.string().optional().describe("篩選目標活動 ID"),
	page: z.coerce.number().int().min(1).default(1).describe("頁數"),
	limit: z.coerce.number().int().min(1).max(100).default(20).describe("每頁項目數")
});

export const EmailCampaignCreateBodySchema = EmailCampaignCreateRequestSchema;

export const EmailCampaignUpdateBodySchema = EmailCampaignUpdateRequestSchema;

export const PreviewRecipientsBodySchema = z.object({
	targetAudience: TargetAudienceSchema.optional().describe("目標受眾篩選條件")
});

export const EmailCampaignResponseSchema = ApiResponseSchema(AdminEmailCampaignSchema);

export const EmailCampaignsListResponseSchema = PaginatedResponseSchema(AdminEmailCampaignSchema);

const CampaignRecipientsSchema = z.object({
	campaignId: z.string().optional(),
	recipientCount: z.number().int().min(0),
	recipients: z.array(z.object({ id: z.string(), email: z.string() }))
});

const campaignErrorResponses = {
	401: ErrorResponseSchema,
	403: ErrorResponseSchema,
	404: ErrorResponseSchema,
	422: ErrorResponseSchema,
	500: ErrorResponseSchema
} as const;

export const emailCampaignSchemas = {
	listEmailCampaigns: {
		description: "獲取郵件發送記錄",
		tags: ["admin/email-campaigns"],
		querystring: EmailCampaignListQuerySchema,
		response: {
			200: EmailCampaignsListResponseSchema,
			...campaignErrorResponses
		}
	},
	createEmailCampaign: {
		description: "創建新郵件任務",
		tags: ["admin/email-campaigns"],
		body: EmailCampaignCreateBodySchema,
		response: {
			201: EmailCampaignResponseSchema,
			...campaignErrorResponses
		}
	},
	updateEmailCampaign: {
		description: "更新郵件任務",
		tags: ["admin/email-campaigns"],
		params: CampaignIdParamSchema,
		body: EmailCampaignUpdateBodySchema,
		response: {
			200: EmailCampaignResponseSchema,
			...campaignErrorResponses
		}
	},
	getEmailCampaignStatus: {
		description: "獲取郵件發送狀態",
		tags: ["admin/email-campaigns"],
		params: CampaignIdParamSchema,
		response: {
			200: ApiResponseSchema(EmailCampaignStatusResponseSchema),
			...campaignErrorResponses
		}
	},
	previewEmailCampaign: {
		description: "預覽郵件內容",
		tags: ["admin/email-campaigns"],
		params: CampaignIdParamSchema,
		response: {
			200: ApiResponseSchema(
				z.object({
					campaignId: z.string(),
					subject: z.string(),
					previewHtml: z.string(),
					previewText: z.string()
				})
			),
			...campaignErrorResponses
		}
	},
	calculateRecipients: {
		description: "計算收件人數量",
		tags: ["admin/email-campaigns"],
		params: CampaignIdParamSchema,
		response: {
			200: ApiResponseSchema(CampaignRecipientsSchema),
			...campaignErrorResponses
		}
	},
	previewRecipients: {
		description: "預覽收件人（不需建立任務）",
		tags: ["admin/email-campaigns"],
		body: PreviewRecipientsBodySchema,
		response: {
			200: ApiResponseSchema(CampaignRecipientsSchema),
			...campaignErrorResponses
		}
	},
	sendEmailCampaign: {
		description: "發送郵件",
		tags: ["admin/email-campaigns"],
		params: CampaignIdParamSchema,
		body: EmailCampaignSendRequestSchema,
		response: {
			200: ApiResponseSchema(
				z.object({
					id: z.string(),
					status: EmailCampaignStatusSchema,
					totalCount: z.number().int().min(0),
					sentCount: z.number().int().min(0)
				})
			),
			...campaignErrorResponses
		}
	},
	cancelEmailCampaign: {
		description: "取消郵件發送任務",
		tags: ["admin/email-campaigns"],
		params: CampaignIdParamSchema,
		response: {
			200: EmailCampaignResponseSchema,
			...campaignErrorResponses
		}
	},
	listTemplates: {
		description: "取得郵件模板列表",
		tags: ["admin/email-campaigns"],
		response: {
			200: ApiResponseSchema(z.array(z.object({ id: z.string(), name: z.string(), description: z.string(), content: z.string() }))),
			...campaignErrorResponses
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Event Schemas
// ----------------------------------------------------------------------------

export const EventCreateBodySchema = EventCreateRequestSchema;

export const EventUpdateBodySchema = EventUpdateRequestSchema;

export const EventResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: EventSchema
});

export const EventsListResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(EventSchema)
});

export const eventSchemas = {
	createEvent: {
		description: "創建新活動",
		tags: ["admin/events"],
		body: EventCreateBodySchema,
		response: {
			201: EventResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			409: ErrorResponseSchema,
			422: ErrorResponseSchema
		}
	},

	getEvent: {
		description: "取得活動詳情",
		tags: ["events"],
		params: IdParamSchema,
		response: {
			200: EventResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateEvent: {
		description: "更新活動",
		tags: ["admin/events"],
		body: EventUpdateBodySchema,
		params: IdParamSchema,
		response: {
			200: EventResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			422: ErrorResponseSchema
		}
	},

	deleteEvent: {
		description: "刪除活動",
		tags: ["admin/events"],
		params: IdParamSchema,
		response: {
			200: SuccessResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema
		}
	},

	listEvents: {
		description: "取得活動列表",
		tags: ["events"],
		querystring: z.object({
			isActive: QueryBooleanSchema.optional().describe("篩選啟用狀態")
		}),
		response: {
			200: EventsListResponseSchema
		}
	}
} as const;

export const eventTicketsResponse = {
	200: z.object({
		success: z.literal(true),
		message: z.string(),
		data: z.array(PublicTicketListItemSchema)
	}),
	404: ErrorResponseSchema,
	500: ErrorResponseSchema
} as const;

export const publicEventsListResponse = {
	200: z.object({
		success: z.literal(true),
		message: z.string(),
		data: z.array(PublicEventListItemSchema)
	}),
	500: ErrorResponseSchema
} as const;

export const eventStatsResponse = {
	200: z.object({
		success: z.literal(true),
		message: z.string(),
		data: EventStatsSchema
	}),
	404: ErrorResponseSchema,
	500: ErrorResponseSchema
} as const;

// ----------------------------------------------------------------------------
// Event Form Field Schemas
// ----------------------------------------------------------------------------

export const EventFormFieldCreateBodySchema = EventFormFieldCreateRequestSchema;

export const EventFormFieldUpdateBodySchema = EventFormFieldUpdateRequestSchema;

export const EventFormFieldResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: EventFormFieldSchema
});

export const EventFormFieldsListResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(EventFormFieldSchema)
});

export const eventFormFieldSchemas = {
	createEventFormField: {
		description: "創建活動表單欄位",
		tags: ["admin/events"],
		body: EventFormFieldCreateBodySchema,
		response: {
			201: EventFormFieldResponseSchema,
			400: z.union([ErrorResponseSchema, ValidationErrorSchema]),
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	},

	getEventFormField: {
		description: "取得活動表單欄位詳情",
		tags: ["admin/events"],
		params: IdParamSchema,
		response: {
			200: EventFormFieldResponseSchema,
			404: ErrorResponseSchema
		}
	},

	updateEventFormField: {
		description: "更新活動表單欄位",
		tags: ["admin/events"],
		body: EventFormFieldUpdateBodySchema,
		params: IdParamSchema,
		response: {
			200: EventFormFieldResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	},

	deleteEventFormField: {
		description: "刪除活動表單欄位",
		tags: ["admin/events"],
		params: IdParamSchema,
		response: {
			200: SuccessResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	},

	listEventFormFields: {
		description: "取得活動表單欄位列表",
		tags: ["admin/events"],
		querystring: z.object({
			eventId: z.string().optional().describe("篩選活動 ID")
		}),
		response: {
			200: EventFormFieldsListResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Invitation Code Schemas
// ----------------------------------------------------------------------------

export const InvitationCodeCreateBodySchema = InvitationCodeCreateRequestSchema;

export const InvitationCodeUpdateBodySchema = InvitationCodeUpdateRequestSchema;

export const InvitationCodeValidateBodySchema = InvitationCodeVerifyRequestSchema;

export const InvitationCodeResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: InvitationCodeSchema
});

export const InvitationCodesListResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(InvitationCodeSchema)
});

export const invitationCodeSchemas = {
	createInvitationCode: {
		description: "創建新邀請碼",
		tags: ["admin/invitation-codes"],
		body: InvitationCodeCreateBodySchema,
		response: {
			201: InvitationCodeResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			409: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	getInvitationCode: {
		description: "取得邀請碼詳情",
		tags: ["admin/invitation-codes"],
		params: IdParamSchema,
		response: {
			200: InvitationCodeResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateInvitationCode: {
		description: "更新邀請碼",
		tags: ["admin/invitation-codes"],
		body: InvitationCodeUpdateBodySchema,
		params: IdParamSchema,
		response: {
			200: InvitationCodeResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	deleteInvitationCode: {
		description: "刪除邀請碼",
		tags: ["admin/invitation-codes"],
		params: IdParamSchema,
		response: {
			200: SuccessResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	listInvitationCodes: {
		description: "取得邀請碼列表",
		tags: ["admin/invitation-codes"],
		querystring: z.object({
			ticketId: z.string().optional().describe("篩選票券 ID"),
			isActive: QueryBooleanSchema.optional().describe("篩選啟用狀態"),
			eventId: z.string().optional().describe("篩選活動 ID")
		}),
		response: {
			200: InvitationCodesListResponseSchema,
			500: ErrorResponseSchema
		}
	},

	validateInvitationCode: {
		description: "驗證邀請碼",
		tags: ["public"],
		body: InvitationCodeValidateBodySchema,
		response: {
			200: z.object({
				success: z.literal(true),
				message: z.string(),
				data: z.object({
					isValid: z.boolean().describe("是否有效"),
					code: z.string().describe("邀請碼"),
					remainingUses: z.number().int().optional().describe("剩餘使用次數")
				})
			}),
			400: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Referral Schemas
// ----------------------------------------------------------------------------

export const ReferralPropertiesSchema = ReferralSchema.extend({
	description: z.string().optional().describe("描述"),
	usedCount: z.number().int().min(0).optional().describe("使用次數")
});

export const ReferralCreateBodySchema = z.object({
	eventId: z.string().describe("活動 ID"),
	code: z.string().min(1).describe("推薦碼"),
	description: z.string().optional().describe("描述")
});

export const ReferralUpdateBodySchema = z.object({
	code: z.string().min(1).optional().describe("推薦碼"),
	description: z.string().optional().describe("描述"),
	isActive: z.boolean().optional().describe("是否啟用")
});

export const ReferralValidateBodySchema = ReferralValidateRequestSchema;

export const ReferralResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: ReferralPropertiesSchema
});

export const ReferralsListResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(ReferralPropertiesSchema)
});

export const ReferralUsageListResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(ReferralUsageSchema)
});

export const referralStatsResponse = {
	200: z.object({
		success: z.literal(true),
		message: z.string(),
		data: RegistrationStatsSchema
	}),
	401: ErrorResponseSchema,
	403: ErrorResponseSchema,
	404: ErrorResponseSchema,
	500: ErrorResponseSchema
} as const;

// Admin Referral Query/Body Schemas
export const ReferralTreeParamSchema = z.object({
	regId: z.string().describe("報名 ID")
});

export const ReferralQualifiedQuerySchema = z.object({
	minReferrals: z.coerce.number().int().min(1).default(1).describe("最小推薦人數")
});

export const ReferralDrawBodySchema = z.object({
	minReferrals: z.coerce.number().int().min(1).default(1).describe("最小推薦人數"),
	drawCount: z.coerce.number().int().min(1).default(1).describe("抽選人數"),
	seed: z.string().optional().describe("種子")
});

export const ReferralStatsQuerySchema = z.object({
	startDate: z.string().optional().describe("開始日期"),
	endDate: z.string().optional().describe("結束日期")
});

// Admin Referrals Response Schemas
export const ReferralOverviewResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.object({
		totalReferrals: z.number().int(),
		uniqueReferrers: z.number().int(),
		conversionRate: z.number(),
		topReferrers: z.array(
			z.object({
				id: z.string(),
				code: z.string(),
				email: z.string(),
				name: z.string(),
				referralCount: z.number().int()
			})
		)
	})
});

export const ReferralLeaderboardResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(
		z.object({
			rank: z.number().int(),
			id: z.string(),
			code: z.string(),
			email: z.string(),
			name: z.string(),
			referralCount: z.number().int(),
			createdAt: z.coerce.date()
		})
	)
});

export const ReferralTreeResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: ReferralTreeNodeSchema
});

export const ReferralQualifiedResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(
		z.object({
			id: z.string(),
			code: z.string(),
			email: z.string(),
			name: z.string(),
			referralCount: z.number().int(),
			createdAt: z.coerce.date()
		})
	)
});

export const ReferralDrawResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.object({
		drawResults: z.array(
			z.object({
				rank: z.number().int(),
				id: z.string(),
				code: z.string(),
				email: z.string(),
				name: z.string(),
				referralCount: z.number().int()
			})
		),
		drawCount: z.number().int(),
		eligibleCount: z.number().int(),
		seed: z.string()
	})
});

export const ReferralStatsResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.object({
		dailyStats: z.array(
			z.object({
				date: z.string(),
				count: z.number().int()
			})
		),
		conversionFunnel: z.array(
			z.object({
				stage: z.string(),
				count: z.union([z.number(), z.string()])
			})
		),
		topSources: z.array(
			z.object({
				source: z.string(),
				count: z.number().int()
			})
		)
	})
});

export const referralSchemas = {
	createReferral: {
		description: "創建新推薦碼",
		tags: ["referrals"],
		body: ReferralCreateBodySchema,
		response: {
			201: ReferralResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			409: ErrorResponseSchema
		}
	},

	getReferral: {
		description: "取得推薦碼詳情",
		tags: ["referrals"],
		params: IdParamSchema,
		response: {
			200: ReferralResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	},

	updateReferral: {
		description: "更新推薦碼",
		tags: ["referrals"],
		body: ReferralUpdateBodySchema,
		params: IdParamSchema,
		response: {
			200: ReferralResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	},

	deleteReferral: {
		description: "刪除推薦碼",
		tags: ["referrals"],
		params: IdParamSchema,
		response: {
			200: SuccessResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	},

	listReferrals: {
		description: "取得推薦碼列表",
		tags: ["referrals"],
		querystring: z.object({
			eventId: z.string().optional().describe("篩選活動 ID"),
			isActive: QueryBooleanSchema.optional().describe("篩選啟用狀態")
		}),
		response: {
			200: ReferralsListResponseSchema,
			401: ErrorResponseSchema
		}
	},

	validateReferral: {
		description: "驗證推薦碼",
		tags: ["public"],
		body: ReferralValidateBodySchema,
		response: {
			200: z.object({
				success: z.literal(true),
				message: z.string(),
				data: ReferralValidationSchema
			}),
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	getReferralUsage: {
		description: "取得推薦碼使用記錄",
		tags: ["admin/referrals"],
		params: IdParamSchema,
		response: {
			200: ReferralUsageListResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Registration Schemas
// ----------------------------------------------------------------------------

export const RegistrationCreateBodySchema = RegistrationCreateRequestSchema;

export const RegistrationUpdateBodySchema = RegistrationUpdateRequestSchema;

export const RegistrationQuerySchema = z.object({
	page: z.coerce.number().int().min(1).default(1).describe("頁數"),
	limit: z.coerce.number().int().min(1).default(10).describe("每頁項目數"),
	eventId: z.string().optional().describe("篩選活動 ID"),
	status: RegistrationStatusSchema.optional().describe("篩選報名狀態"),
	userId: z.string().optional().describe("篩選用戶 ID")
});

export const RegistrationResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: RegistrationSchema
});

export const RegistrationHoldResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: RegistrationHoldSchema
});

export const AdminRegistrationsListResponseSchema = PaginatedResponseSchema(AdminRegistrationSchema);

export const userRegistrationsResponse = {
	200: z.object({
		success: z.literal(true),
		message: z.string(),
		data: z.array(UserRegistrationListItemSchema)
	}),
	500: ErrorResponseSchema
} as const;

export const registrationSchemas = {
	createRegistration: {
		description: "創建新報名",
		tags: ["registrations"],
		body: RegistrationCreateBodySchema,
		response: {
			201: RegistrationResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	holdRegistration: {
		description: "保留座位，讓用戶在時限內填寫報名表單",
		tags: ["registrations"],
		body: RegistrationHoldRequestSchema,
		response: {
			200: RegistrationHoldResponseSchema,
			201: RegistrationHoldResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	getUserRegistrations: {
		description: "取得用戶的報名記錄",
		tags: ["registrations"],
		response: userRegistrationsResponse
	},

	getRegistration: {
		description: "取得特定報名記錄",
		tags: ["registrations"],
		params: IdParamSchema,
		response: {
			200: RegistrationResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateRegistration: {
		description: "更新報名",
		tags: ["registrations"],
		body: RegistrationUpdateBodySchema,
		params: IdParamSchema,
		response: {
			200: RegistrationResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateOwnRegistration: {
		description: "更新自己的報名表單內容",
		tags: ["registrations"],
		body: AttendeeRegistrationUpdateRequestSchema,
		params: IdParamSchema,
		response: {
			200: RegistrationResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	cancelRegistration: {
		description: "取消報名",
		tags: ["registrations"],
		params: IdParamSchema,
		response: {
			200: SuccessResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			409: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	listRegistrations: {
		description: "取得報名列表",
		tags: ["admin/registrations"],
		querystring: RegistrationQuerySchema,
		response: {
			200: AdminRegistrationsListResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// SMS Verification Schemas
// ----------------------------------------------------------------------------

export const smsVerificationSchemas = {
	send: {
		description: "發送簡訊驗證碼",
		tags: ["sms-verification"],
		body: SendVerificationRequestSchema,
		response: {
			200: ApiResponseSchema(z.object({ expiresAt: z.date().describe("驗證碼到期時間") })),
			401: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	verify: {
		description: "驗證簡訊驗證碼",
		tags: ["sms-verification"],
		body: VerifyCodeRequestSchema,
		response: {
			200: ApiResponseSchema(z.object({ verified: z.boolean() })),
			401: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	status: {
		description: "取得用戶的手機驗證狀態",
		tags: ["sms-verification"],
		response: {
			200: ApiResponseSchema(z.object({ phoneNumber: z.string().nullable().optional(), phoneVerified: z.boolean() })),
			401: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Ticket Schemas
// ----------------------------------------------------------------------------

export const TicketCreateBodySchema = TicketCreateRequestSchema;

export const TicketUpdateBodySchema = TicketUpdateRequestSchema;

export const TicketResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: TicketSchema
});

export const TicketsListResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(TicketSchema)
});

export const ticketSchemas = {
	createTicket: {
		description: "創建新票券",
		tags: ["admin/tickets"],
		body: TicketCreateBodySchema,
		response: {
			201: TicketResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	getTicket: {
		description: "取得票券詳情",
		tags: ["admin/tickets"],
		params: IdParamSchema,
		response: {
			200: TicketResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateTicket: {
		description: "更新票券",
		tags: ["admin/tickets"],
		body: TicketUpdateBodySchema,
		params: IdParamSchema,
		response: {
			200: TicketResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	deleteTicket: {
		description: "刪除票券",
		tags: ["admin/tickets"],
		params: IdParamSchema,
		response: {
			200: SuccessResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	listTickets: {
		description: "取得票券列表",
		tags: ["admin/tickets"],
		querystring: z.object({
			eventId: z.string().optional().describe("篩選活動 ID"),
			isActive: QueryBooleanSchema.optional().describe("篩選啟用狀態")
		}),
		response: {
			200: TicketsListResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// User Schemas
// ----------------------------------------------------------------------------

export const UserCreateBodySchema = z.object({
	name: z.string().min(1).describe("用戶名稱"),
	email: z.email().describe("電子郵件"),
	role: UserRoleSchema.describe("用戶角色"),
	permissions: z.array(z.string()).optional().describe("用戶權限列表")
});

export const UserUpdateBodySchema = z.object({
	name: z.string().min(1).optional().describe("用戶名稱"),
	email: z.email().optional().describe("電子郵件"),
	role: UserRoleSchema.optional().describe("用戶角色"),
	permissions: z.array(z.string()).optional().describe("可管理的活動 ID 列表"),
	roleId: z.string().nullable().optional().describe("自訂角色 ID（role 為 custom 時使用）"),
	isActive: z.boolean().optional().describe("是否啟用")
});

export const ProfileUpdateBodySchema = z.object({
	name: z.string().min(1).optional().describe("用戶名稱"),
	image: z.string().optional().describe("用戶頭像 URL")
});

export const ChangePasswordBodySchema = z.object({
	currentPassword: z.string().describe("目前密碼"),
	newPassword: z.string().min(6).describe("新密碼")
});

export const UserResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: UserSchema
});

export const UsersListResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(UserSchema)
});

export const userSchemas = {
	createUser: {
		description: "創建新用戶",
		tags: ["admin/users"],
		body: UserCreateBodySchema,
		response: {
			201: UserResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			409: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	getUser: {
		description: "取得用戶詳情",
		tags: ["admin/users"],
		params: IdParamSchema,
		response: {
			200: UserResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateUser: {
		description: "更新用戶",
		tags: ["admin/users"],
		body: UserUpdateBodySchema,
		params: IdParamSchema,
		response: {
			200: UserResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateProfile: {
		description: "更新個人資料",
		tags: ["auth"],
		body: ProfileUpdateBodySchema,
		response: {
			200: UserResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	changePassword: {
		description: "變更密碼",
		tags: ["auth"],
		body: ChangePasswordBodySchema,
		response: {
			200: SuccessResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	listUsers: {
		description: "取得用戶列表",
		tags: ["admin/users"],
		querystring: z.object({
			role: UserRoleSchema.optional().describe("篩選角色"),
			isActive: QueryBooleanSchema.optional().describe("篩選啟用狀態")
		}),
		response: {
			200: UsersListResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Admin Role Schemas
// ----------------------------------------------------------------------------

export const RoleResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: RoleSchema
});

export const RolesListResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(RoleSchema)
});

export const roleSchemas = {
	listRoles: {
		description: "取得自訂角色列表",
		tags: ["admin/roles"],
		response: {
			200: RolesListResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	createRole: {
		description: "建立自訂角色",
		tags: ["admin/roles"],
		body: RoleCreateRequestSchema,
		response: {
			201: RoleResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			409: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateRole: {
		description: "更新自訂角色",
		tags: ["admin/roles"],
		params: IdParamSchema,
		body: RoleUpdateRequestSchema,
		response: {
			200: RoleResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	deleteRole: {
		description: "刪除自訂角色（仍有用戶使用時無法刪除）",
		tags: ["admin/roles"],
		params: IdParamSchema,
		response: {
			200: SuccessResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Public Ticket Schemas
// ----------------------------------------------------------------------------

export const PublicTicketIdParamSchema = z.object({
	id: z.string()
});

export const PublicTicketResponseSchema = ApiResponseSchema(PublicTicketDetailSchema);

export const publicTicketSchemas = {
	getPublicTicket: {
		description: "獲取票券公開資訊",
		tags: ["tickets"],
		params: PublicTicketIdParamSchema,
		response: {
			200: PublicTicketResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Public Events Additional Schemas
// ----------------------------------------------------------------------------

export const PublicEventsQuerySchema = z.object({
	isActive: QueryBooleanSchema.optional(),
	upcoming: QueryBooleanSchema.optional()
});

export const TicketFormFieldsResponseSchema = z.object({
	success: z.boolean(),
	message: z.string(),
	data: z.array(PublicEventFormFieldSchema)
});

export const PublicEventDetailResponseSchema = ApiResponseSchema(PublicEventDetailSchema);

export const publicEventSchemas = {
	getEventInfo: {
		description: "獲取活動公開資訊，包含提前註冊與索票時間",
		tags: ["events"],
		params: IdParamSchema,
		response: {
			200: PublicEventDetailResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getTicketFormFields: {
		description: "獲取活動報名表單欄位（透過票券 ID）",
		tags: ["events"],
		params: PublicTicketIdParamSchema,
		response: {
			200: TicketFormFieldsResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	listPublicEvents: {
		description: "獲取所有活動列表",
		tags: ["events"],
		querystring: PublicEventsQuerySchema,
		response: publicEventsListResponse
	}
} as const;

// ----------------------------------------------------------------------------
// Admin Ticket Analytics Schemas
// ----------------------------------------------------------------------------

export const TicketAnalyticsResponseSchema = ApiResponseSchema(TicketAnalyticsSchema);

export const TicketReorderBodySchema = z.object({
	tickets: z.array(
		z.object({
			id: z.string(),
			order: z.number()
		})
	)
});

export const TicketReorderResponseSchema = z.object({
	success: z.boolean(),
	message: z.string().optional(),
	data: z.null()
});

export const adminTicketSchemas = {
	getTicketAnalytics: {
		description: "取得票券銷售分析",
		tags: ["admin/tickets"],
		params: IdParamSchema,
		response: {
			200: TicketAnalyticsResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	reorderTickets: {
		description: "重新排序票券",
		tags: ["admin/tickets"],
		body: TicketReorderBodySchema,
		response: {
			200: TicketReorderResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Admin Registration Schemas
// ----------------------------------------------------------------------------

export const RegistrationExportQuerySchema = z.object({
	eventId: z.string().optional(),
	status: RegistrationStatusSchema.optional(),
	format: z.enum(["csv", "excel"]).default("csv").optional()
});

export const RegistrationDeleteResponseSchema = z.object({
	success: z.boolean(),
	message: z.string().optional(),
	data: z.object({ id: z.string(), email: z.string() }).optional()
});

export const GoogleSheetsServiceAccountResponseSchema = ApiResponseSchema(z.object({ email: z.string() }));

export const GoogleSheetsSyncBodySchema = z.object({
	eventId: z.string(),
	sheetsUrl: z.string().trim().min(1),
	autoSync: z.boolean().optional()
});

export const GoogleSheetsSettingsQuerySchema = z.object({
	eventId: z.string()
});

export const GoogleSheetsSettingsBodySchema = z.object({
	eventId: z.string(),
	autoSync: z.boolean()
});

export const GoogleSheetsSettingsResponseSchema = ApiResponseSchema(GoogleSheetsSettingsSchema);

export const GoogleSheetsSyncResponseSchema = ApiResponseSchema(GoogleSheetsSettingsSchema.extend({ count: z.number() }));

export const adminCheckInSchemas = {
	listAttendees: {
		description: "取得活動的報到名單",
		tags: ["admin/check-ins"],
		querystring: z.object({ eventId: z.string().min(1).describe("活動 ID") }),
		response: {
			200: z.object({ success: z.literal(true), message: z.string(), data: z.array(CheckInAttendeeSchema) }),
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema
		}
	},
	updateCheckIn: {
		description: "報到或取消報到",
		tags: ["admin/check-ins"],
		params: IdParamSchema,
		body: CheckInUpdateRequestSchema,
		response: {
			200: z.object({ success: z.literal(true), message: z.string(), data: CheckInResultSchema }),
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema
		}
	}
} as const;

export const adminRegistrationSchemas = {
	exportRegistrations: {
		description: "匯出報名資料",
		tags: ["admin/registrations"],
		querystring: RegistrationExportQuerySchema
	},
	deleteRegistration: {
		description: "刪除報名記錄",
		tags: ["admin/registrations"],
		params: IdParamSchema,
		response: {
			200: RegistrationDeleteResponseSchema,
			404: ErrorResponseSchema
		}
	},
	getGoogleSheetsServiceAccount: {
		description: "取得 Google Sheets 服務帳號 Email",
		tags: ["admin/registrations"],
		response: {
			200: GoogleSheetsServiceAccountResponseSchema
		}
	},
	syncGoogleSheets: {
		description: "同步報名資料到 Google Sheets",
		tags: ["admin/registrations"],
		body: GoogleSheetsSyncBodySchema,
		response: {
			200: GoogleSheetsSyncResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getGoogleSheetsSettings: {
		description: "取得活動的 Google Sheets 同步設定與狀態",
		tags: ["admin/registrations"],
		querystring: GoogleSheetsSettingsQuerySchema,
		response: {
			200: GoogleSheetsSettingsResponseSchema,
			404: ErrorResponseSchema
		}
	},
	updateGoogleSheetsSettings: {
		description: "開啟或關閉 Google Sheets 自動同步",
		tags: ["admin/registrations"],
		body: GoogleSheetsSettingsBodySchema,
		response: {
			200: GoogleSheetsSettingsResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Admin Event Form Fields Reorder Schemas
// ----------------------------------------------------------------------------

export const EventFormFieldReorderParamsSchema = z.object({
	eventId: z.string()
});

export const EventFormFieldReorderBodySchema = z.object({
	fieldOrders: z.array(
		z.object({
			id: z.string(),
			order: z.number().int().min(0)
		})
	)
});

export const EventFormFieldReorderResponseSchema = z.object({
	success: z.boolean(),
	message: z.string(),
	data: z.null()
});

export const adminEventFormFieldSchemas = {
	reorderEventFormFields: {
		description: "重新排序活動表單欄位",
		tags: ["admin/events"],
		params: EventFormFieldReorderParamsSchema,
		body: EventFormFieldReorderBodySchema,
		response: {
			200: EventFormFieldReorderResponseSchema,
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Admin Event Dashboard Schemas
// ----------------------------------------------------------------------------

export const EventDashboardParamsSchema = z.object({
	eventId: z.string()
});

export const EventDashboardResponseSchema = ApiResponseSchema(EventDashboardDataSchema);

export const eventDashboardSchemas = {
	getEventDashboard: {
		description: "取得活動專屬儀表板數據",
		tags: ["admin/analytics"],
		params: EventDashboardParamsSchema,
		response: {
			200: EventDashboardResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Admin SMS Verification Logs Schemas
// ----------------------------------------------------------------------------

export const SmsVerificationLogsQuerySchema = z.object({
	userId: z.string().optional(),
	phoneNumber: z.string().optional(),
	verified: QueryBooleanSchema.optional(),
	page: z.coerce.number().int().min(1).default(1).optional(),
	limit: z.coerce.number().int().min(1).max(100).default(20).optional()
});

export const SmsVerificationLogSchema = z.object({
	id: z.string(),
	userId: z.string(),
	phoneNumber: z.string(),
	/** Never the real code: "******" once verified, otherwise "EXPIRED" or "PENDING" */
	code: z.string(),
	verified: z.boolean(),
	expiresAt: z.date(),
	createdAt: z.date(),
	updatedAt: z.date(),
	user: z.object({
		id: z.string(),
		email: z.string(),
		name: z.string().nullable()
	})
});

export const smsVerificationLogsSchemas = {
	getSmsVerificationLogs: {
		description: "取得簡訊驗證記錄",
		tags: ["admin/sms-verification"],
		querystring: SmsVerificationLogsQuerySchema,
		response: {
			200: ApiResponseSchema(
				z.object({
					logs: z.array(SmsVerificationLogSchema),
					pagination: z.object({
						page: z.number().int(),
						limit: z.number().int(),
						total: z.number().int(),
						totalPages: z.number().int()
					})
				})
			),
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getSmsVerificationStats: {
		description: "取得簡訊驗證統計",
		tags: ["admin/sms-verification"],
		response: {
			200: ApiResponseSchema(
				z.object({
					totalSent: z.number().int(),
					totalVerified: z.number().int(),
					totalExpired: z.number().int(),
					successRate: z.number().describe("驗證成功率 (0-100)"),
					recentActivity: z.number().int().describe("近 7 天發送數")
				})
			),
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Public Referral Schemas
// ----------------------------------------------------------------------------

export const RegIdParamSchema = z.object({
	regId: z.string()
});

export const ReferralLinkResponseSchema = z.object({
	success: z.boolean(),
	message: z.string().optional(),
	data: z.object({
		id: z.string(),
		referralLink: z.string(),
		referralCode: z.string(),
		eventId: z.string()
	})
});

// Public Referral Ranking Schemas
export const PublicReferralRankingQuerySchema = z.object({
	eventId: z.string().describe("活動 ID"),
	limit: z.coerce.number().int().min(1).max(100).default(50).optional().describe("排行榜顯示數量")
});

export const PublicReferralRankingItemSchema = z.object({
	rank: z.number().int().describe("排名"),
	censoredName: z.string().describe("遮蔽後的名稱"),
	referralCount: z.number().int().describe("推薦數量"),
	isCurrentUser: z.boolean().describe("是否為當前用戶")
});

export const PublicReferralRankingResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.object({
		rankings: z.array(PublicReferralRankingItemSchema),
		currentUserRank: z.number().int().nullable().describe("當前用戶排名"),
		currentUserReferralCount: z.number().int().nullable().describe("當前用戶推薦數量"),
		currentUserHasTicket: z.boolean().nullable().optional().describe("當前用戶是否已取得門票，未登入為 null"),
		totalParticipants: z.number().int().describe("參與人數")
	})
});

// A signed-in user's own referral code and the code they came from, per event
export const MyReferralResponseSchema = ApiResponseSchema(MyReferralSchema);

export const MyReferralStatsResponseSchema = ApiResponseSchema(MyReferralStatsSchema);

export const ReferralSourceUpdateBodySchema = ReferralSourceUpdateRequestSchema;

export const ReferralSourceResponseSchema = ApiResponseSchema(ReferralSourceSchema);

export const publicReferralSchemas = {
	getMyReferral: {
		description: "取得自己在活動的推薦碼，尚未開放時 available 為 false",
		tags: ["referrals"],
		params: IdParamSchema,
		response: {
			200: MyReferralResponseSchema,
			401: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getMyReferralStats: {
		description: "取得自己在活動的推薦成果",
		tags: ["referrals"],
		params: IdParamSchema,
		response: {
			200: MyReferralStatsResponseSchema,
			401: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getReferralSource: {
		description: "取得帳號在活動的推薦來源",
		tags: ["referrals"],
		params: IdParamSchema,
		response: {
			200: ReferralSourceResponseSchema,
			401: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	updateReferralSource: {
		description: "更新帳號在活動的推薦來源，後來的推薦碼會取代先前的",
		tags: ["referrals"],
		params: IdParamSchema,
		body: ReferralSourceUpdateBodySchema,
		response: {
			200: ReferralSourceResponseSchema,
			400: ErrorResponseSchema,
			401: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getReferralLink: {
		description: "獲取專屬推薦連結",
		tags: ["referrals"],
		params: RegIdParamSchema,
		response: {
			200: ReferralLinkResponseSchema,
			401: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getReferralStats: {
		description: "獲取個人推薦統計",
		tags: ["referrals"],
		params: RegIdParamSchema,
		response: referralStatsResponse
	},
	getReferralRanking: {
		description: "獲取推薦排行榜（公開）",
		tags: ["referrals"],
		querystring: PublicReferralRankingQuerySchema,
		response: {
			200: PublicReferralRankingResponseSchema,
			400: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Public Invitation Code Schemas
// ----------------------------------------------------------------------------

export const InvitationCodeParamSchema = z.object({
	code: z.string()
});

export const InvitationCodeTicketIdQuerySchema = z.object({
	ticketId: z.string()
});

export const publicInvitationCodeSchemas = {
	verifyInvitationCode: {
		description: "驗證邀請碼並返回可用票種",
		tags: ["invitation-codes"],
		body: InvitationCodeValidateBodySchema,
		response: {
			200: z.object({
				success: z.literal(true),
				message: z.string(),
				data: InvitationCodeVerificationSchema
			}),
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getInvitationCodeInfo: {
		description: "獲取邀請碼資訊",
		tags: ["invitation-codes"],
		params: InvitationCodeParamSchema,
		querystring: InvitationCodeTicketIdQuerySchema,
		response: {
			200: ApiResponseSchema(
				InvitationCodeInfoSchema.pick({ id: true, code: true, name: true, usedCount: true, usageLimit: true, validFrom: true, validUntil: true }).extend({
					ticket: z.object({
						event: z.object({
							name: LocalizedTextSchema,
							startDate: z.date(),
							endDate: z.date()
						})
					}),
					isValid: z.boolean(),
					isExpired: z.boolean(),
					isNotYetValid: z.boolean(),
					isUsageExceeded: z.boolean(),
					remainingUses: z.number().int().min(0).nullable()
				})
			),
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Admin Referral Schemas
// ----------------------------------------------------------------------------

export const adminReferralSchemas = {
	getReferralOverview: {
		description: "推薦機制總覽統計",
		tags: ["admin/referrals"],
		response: {
			200: ReferralOverviewResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getReferralLeaderboard: {
		description: "推薦排行榜",
		tags: ["admin/referrals"],
		querystring: PaginationQuerySchemaExtended,
		response: {
			200: ReferralLeaderboardResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getReferralTree: {
		description: "獲取推薦擴譜圖數據",
		tags: ["admin/referrals"],
		params: ReferralTreeParamSchema,
		response: {
			200: ReferralTreeResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getQualifiedReferrers: {
		description: "獲取達標推薦者名單",
		tags: ["admin/referrals"],
		querystring: ReferralQualifiedQuerySchema,
		response: {
			200: ReferralQualifiedResponseSchema,
			500: ErrorResponseSchema
		}
	},
	drawReferrers: {
		description: "從達標者中隨機抽選",
		tags: ["admin/referrals"],
		body: ReferralDrawBodySchema,
		response: {
			200: ReferralDrawResponseSchema,
			400: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getReferralStats: {
		description: "推薦統計報表",
		tags: ["admin/referrals"],
		querystring: ReferralStatsQuerySchema,
		response: {
			200: ReferralStatsResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// Referral results of one event, counted per person (see getReferralStandings). `getReferralTree` above stays as it is.
export const ReferralEventQuerySchema = z.object({
	eventId: z.string().min(1).describe("活動 ID")
});

export const ReferralOptionalEventQuerySchema = z.object({
	eventId: z.string().min(1).optional().describe("活動 ID，不填為所有活動")
});

export const EventReferralLeaderboardQuerySchema = PaginationQuerySchemaExtended.extend(ReferralEventQuerySchema.shape);

export const EventReferralQualifiedQuerySchema = ReferralQualifiedQuerySchema.extend(ReferralEventQuerySchema.shape);

export const EventReferralStatsQuerySchema = ReferralStatsQuerySchema.extend(ReferralOptionalEventQuerySchema.shape);

export const EventReferralDrawBodySchema = ReferralDrawRequestSchema;

export const EventReferralOverviewResponseSchema = ApiResponseSchema(
	z.object({
		totalReferrals: z.number().int(),
		uniqueReferrers: z.number().int(),
		conversionRate: z.number(),
		topReferrers: z.array(AdminReferrerSchema)
	})
);

export const EventReferralLeaderboardResponseSchema = ApiResponseSchema(z.array(AdminRankedReferrerSchema));

export const EventReferralQualifiedResponseSchema = ApiResponseSchema(z.array(AdminReferrerSchema));

export const EventReferralDrawResponseSchema = ApiResponseSchema(ReferralDrawResultSchema);

export const adminEventReferralSchemas = {
	getReferralOverview: {
		description: "推薦機制總覽統計",
		tags: ["admin/referrals"],
		querystring: ReferralOptionalEventQuerySchema,
		response: {
			200: EventReferralOverviewResponseSchema,
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getReferralLeaderboard: {
		description: "活動的推薦排行榜，只列出已取得門票的推薦人",
		tags: ["admin/referrals"],
		querystring: EventReferralLeaderboardQuerySchema,
		response: {
			200: EventReferralLeaderboardResponseSchema,
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getQualifiedReferrers: {
		description: "活動的達標推薦者名單，只列出已取得門票的推薦人",
		tags: ["admin/referrals"],
		querystring: EventReferralQualifiedQuerySchema,
		response: {
			200: EventReferralQualifiedResponseSchema,
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	drawReferrers: {
		description: "從活動的達標推薦者中抽選，相同種子與名單的結果相同",
		tags: ["admin/referrals"],
		body: EventReferralDrawBodySchema,
		response: {
			200: EventReferralDrawResponseSchema,
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getReferralStats: {
		description: "推薦統計報表",
		tags: ["admin/referrals"],
		querystring: EventReferralStatsQuerySchema,
		response: {
			200: ReferralStatsResponseSchema,
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Admin Invitation Code Bulk Schemas
// ----------------------------------------------------------------------------

export const InvitationCodeBulkCreateBodySchema = InvitationCodeBulkCreateRequestSchema;

export const InvitationCodeSendEmailBodySchema = InvitationCodeSendEmailRequestSchema;

export const adminInvitationCodeSchemas = {
	bulkCreateInvitationCodes: {
		description: "批量創建邀請碼",
		tags: ["admin/invitation-codes"],
		body: InvitationCodeBulkCreateBodySchema,
		response: {
			201: z.object({
				success: z.literal(true),
				message: z.string(),
				data: z.object({
					count: z.number(),
					codes: z.array(z.string())
				})
			}),
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	sendInvitationCodeEmail: {
		description: "透過 Email 寄送邀請碼",
		tags: ["admin/invitation-codes"],
		body: InvitationCodeSendEmailBodySchema,
		response: {
			200: SuccessResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Site Settings Schemas
// ----------------------------------------------------------------------------

export const SiteSettingsResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: SiteSettingsSchema
});

export const settingsSchemas = {
	getPublicSettings: {
		description: "取得網站公開設定",
		tags: ["settings"],
		response: {
			200: SiteSettingsResponseSchema,
			500: ErrorResponseSchema
		}
	},

	getSettings: {
		description: "取得網站設定",
		tags: ["admin/settings"],
		response: {
			200: SiteSettingsResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},

	updateSettings: {
		description: "更新網站設定",
		tags: ["admin/settings"],
		body: SiteSettingsUpdateRequestSchema,
		response: {
			200: SiteSettingsResponseSchema,
			401: ErrorResponseSchema,
			403: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
};

// ----------------------------------------------------------------------------
// Public Auth Schemas
// ----------------------------------------------------------------------------

export const AuthPermissionsResponseSchema = z.object({
	success: z.boolean(),
	message: z.string(),
	data: z.object({
		role: z.string(),
		permissions: z.array(z.string()),
		capabilities: z.object({
			canManageUsers: z.boolean(),
			canManageAllEvents: z.boolean(),
			canViewAnalytics: z.boolean(),
			canManageEmailCampaigns: z.boolean(),
			canManageReferrals: z.boolean(),
			canManageSmsLogs: z.boolean(),
			canManageSettings: z.boolean(),
			canManageRoles: z.boolean(),
			managedEventIds: z.array(z.string())
		}),
		grantedPermissions: z.array(z.string()),
		allEvents: z.boolean()
	})
});

export const publicAuthSchemas = {
	getAuthPermissions: {
		description: "取得當前用戶的權限資訊",
		tags: ["auth"],
		response: {
			200: AuthPermissionsResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Admin Webhook Schemas
// ----------------------------------------------------------------------------

export const EventIdParamSchema = z.object({
	eventId: z.string().describe("活動 ID")
});

export const DeliveryIdParamSchema = z.object({
	eventId: z.string().describe("活動 ID"),
	deliveryId: z.string().describe("交付 ID")
});

export const WebhookResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: WebhookEndpointSchema
});

export const WebhookNullableResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: WebhookEndpointSchema.nullable()
});

export const WebhookTestResultResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: WebhookTestResponseSchema
});

export const WebhookResendResultResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: WebhookResendResponseSchema
});

export const WebhookDeliveriesListResponseSchema = PaginatedResponseSchema(WebhookDeliverySchema);

export const webhookSchemas = {
	getWebhook: {
		description: "取得 Webhook 配置",
		tags: ["admin/webhooks"],
		params: EventIdParamSchema,
		response: {
			200: WebhookNullableResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	createWebhook: {
		description: "創建 Webhook",
		tags: ["admin/webhooks"],
		params: EventIdParamSchema,
		body: WebhookEndpointCreateRequestSchema,
		response: {
			201: WebhookResponseSchema,
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			409: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	updateWebhook: {
		description: "更新 Webhook",
		tags: ["admin/webhooks"],
		params: EventIdParamSchema,
		body: WebhookEndpointUpdateRequestSchema,
		response: {
			200: WebhookResponseSchema,
			400: ErrorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	deleteWebhook: {
		description: "刪除 Webhook",
		tags: ["admin/webhooks"],
		params: EventIdParamSchema,
		response: {
			200: SuccessResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	testWebhook: {
		description: "測試 Webhook URL",
		tags: ["admin/webhooks"],
		params: EventIdParamSchema,
		body: WebhookTestRequestSchema,
		response: {
			200: WebhookTestResultResponseSchema,
			400: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getFailedDeliveries: {
		description: "取得失敗的 Webhook 交付記錄",
		tags: ["admin/webhooks"],
		params: EventIdParamSchema,
		querystring: PaginationQuerySchemaExtended,
		response: {
			200: WebhookDeliveriesListResponseSchema,
			500: ErrorResponseSchema
		}
	},
	resendRegistrations: {
		description: "分批重新傳送所有已確認報名的 Webhook",
		tags: ["admin/webhooks"],
		params: EventIdParamSchema,
		body: WebhookResendRequestSchema,
		response: {
			200: WebhookResendResultResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	retryDelivery: {
		description: "重試失敗的 Webhook 交付",
		tags: ["admin/webhooks"],
		params: DeliveryIdParamSchema,
		response: {
			200: SuccessResponseSchema,
			400: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

// ----------------------------------------------------------------------------
// Sponsor Schemas
// ----------------------------------------------------------------------------

export const SponsorResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: SponsorSchema
});

export const SponsorsWithStatsResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(SponsorWithStatsSchema)
});

export const SponsorDailyStatsResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: z.array(SponsorDailyStatSchema)
});

export const PublicSponsorsResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: PublicSponsorsDataSchema
});

export const SponsorSectionTitlesResponseSchema = z.object({
	success: z.literal(true),
	message: z.string(),
	data: SponsorSectionTitlesSchema
});

export const SponsorIdParamSchema = z.object({
	id: z.string().describe("贊助商 ID")
});

export const publicSponsorSchemas = {
	getSponsors: {
		description: "取得活動的贊助商列表",
		tags: ["sponsors"],
		params: z.object({ id: z.string().describe("活動 ID、slug 或 ID 後六碼") }),
		response: {
			200: PublicSponsorsResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	track: {
		description: "回報贊助商曝光與點擊",
		tags: ["sponsors"],
		body: SponsorTrackRequestSchema,
		response: {
			200: SuccessResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;

export const adminSponsorSchemas = {
	listSponsors: {
		description: "取得活動的贊助商列表與曝光數據",
		tags: ["admin/sponsors"],
		params: EventIdParamSchema,
		response: {
			200: SponsorsWithStatsResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getSectionTitles: {
		description: "取得活動贊助商區塊標題",
		tags: ["admin/sponsors"],
		params: EventIdParamSchema,
		response: {
			200: SponsorSectionTitlesResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	updateSectionTitles: {
		description: "更新活動贊助商區塊標題",
		tags: ["admin/sponsors"],
		params: EventIdParamSchema,
		body: SponsorSectionTitlesSchema,
		response: {
			200: SponsorSectionTitlesResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	getDailyStats: {
		description: "取得活動贊助商每日曝光數據",
		tags: ["admin/sponsors"],
		params: EventIdParamSchema,
		response: {
			200: SponsorDailyStatsResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	createSponsor: {
		description: "新增贊助商",
		tags: ["admin/sponsors"],
		params: EventIdParamSchema,
		body: SponsorCreateRequestSchema,
		response: {
			201: SponsorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	updateSponsor: {
		description: "更新贊助商",
		tags: ["admin/sponsors"],
		params: SponsorIdParamSchema,
		body: SponsorUpdateRequestSchema,
		response: {
			200: SponsorResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	deleteSponsor: {
		description: "刪除贊助商",
		tags: ["admin/sponsors"],
		params: SponsorIdParamSchema,
		response: {
			200: SuccessResponseSchema,
			404: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	},
	reorderSponsors: {
		description: "重新排序贊助商",
		tags: ["admin/sponsors"],
		params: EventIdParamSchema,
		body: SponsorReorderRequestSchema,
		response: {
			200: SuccessResponseSchema,
			404: ErrorResponseSchema,
			422: ErrorResponseSchema,
			500: ErrorResponseSchema
		}
	}
} as const;
