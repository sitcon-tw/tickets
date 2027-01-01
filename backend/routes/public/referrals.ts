import prisma from "#config/database";
import { auth } from "#lib/auth";
import { tracer } from "#lib/tracing";
import { requireAuth } from "#middleware/auth";
import { publicReferralSchemas, referralSchemas } from "#schemas";
import { eventRefWhere } from "#utils/event-ref";
import { canViewReferralCode, getEventSaleStatus } from "#utils/event-sale";
import { logger } from "#utils/logger";
import { getOrCreateReferral, getReferralStandings, isRanked, ownedReferralsWhere, type ReferralStanding } from "#utils/referral";
import { findUsableReferral, getReferralSource, REFERRAL_CODE_ERRORS, saveReferralSource } from "#utils/referral-source";
import { errorResponse, notFoundResponse, successResponse, validationErrorResponse } from "#utils/response";
import { SpanStatusCode } from "@opentelemetry/api";
import { LocalizedTextSchema, RegistrationStatusSchema, type MyReferralStats } from "@sitcontix/types";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { fromNodeHeaders } from "better-auth/node";

const componentLogger = logger.child({ component: "public/referrals" });

/** The event an `:id` in the URL points at, with what decides whether referral codes are available yet */
const findEvent = async (ref: string) =>
	prisma.event.findFirst({
		where: { ...(await eventRefWhere(ref)), isActive: true },
		select: {
			id: true,
			slug: true,
			preRegistrationStart: true,
			tickets: { select: { isActive: true, hidden: true, requireInviteCode: true, saleStart: true, saleEnd: true } }
		}
	});

const userHasTicket = async (userId: string, eventId: string): Promise<boolean> =>
	(await prisma.registration.findFirst({ where: { userId, eventId, status: "confirmed" }, select: { id: true } })) !== null;

/** Someone's own confirmed registration. The endpoints that take a registration id are for its owner only. */
const findOwnTicket = async (id: string, userId: string) =>
	prisma.registration.findFirst({ where: { id, userId, status: "confirmed" }, select: { email: true, event: { select: { id: true, slug: true } } } });

/** Same format the frontend builds: /{locale}/{event slug or last 6 chars of the event id}?ref={code} */
const buildReferralLink = (event: { id: string; slug: string | null }, code: string): string => {
	const baseUrl = process.env.FRONTEND_URI || "http://localhost:4321";
	return `${baseUrl}/zh-Hant/${encodeURIComponent(event.slug || event.id.slice(-6))}?ref=${encodeURIComponent(code)}`;
};

const maskEmail = (email: string): string =>
	email.replace(/^(.{1,2}).*?(@.+)$/, (match, start, domain) => {
		const maskedLength = Math.max(3, match.length - start.length - domain.length);
		return start + "*".repeat(maskedLength) + domain;
	});

/** Who registered with any of someone's codes. Follows the rules of `getReferralStandings`, so the numbers match the ranking. */
async function getPersonalStats(userId: string, eventId: string): Promise<MyReferralStats> {
	const [hasTicket, usages] = await Promise.all([
		userHasTicket(userId, eventId),
		prisma.referralUsage.findMany({
			where: { referral: { ...ownedReferralsWhere(userId, eventId), isActive: true }, registration: { userId: { not: userId } } },
			select: { id: true, usedAt: true, registration: { select: { status: true, email: true, ticket: { select: { name: true } } } } },
			distinct: ["registrationId"],
			orderBy: { usedAt: "desc" }
		})
	]);

	return {
		hasTicket,
		totalReferrals: usages.length,
		successfulReferrals: usages.filter(usage => usage.registration.status === "confirmed").length,
		referralList: usages.map(({ id, usedAt, registration }) => ({
			// Usage id, not the referred person's registration id (registration ids must stay private)
			id,
			status: RegistrationStatusSchema.parse(registration.status),
			ticketName: LocalizedTextSchema.parse(registration.ticket.name),
			registeredAt: usedAt,
			email: maskEmail(registration.email)
		}))
	};
}

const STANDINGS_TTL_MS = 5000;
const recentStandings = new Map<string, Promise<ReferralStanding[]>>();

/**
 * Standings for the public ranking, shared for a few seconds. Counting a few thousand codes keeps the process busy for
 * tens of milliseconds, which would slow down registrations if everyone who opens the ranking meanwhile caused it.
 */
function getRecentStandings(eventId: string): Promise<ReferralStanding[]> {
	let standings = recentStandings.get(eventId);
	if (!standings) {
		standings = getReferralStandings(eventId);
		recentStandings.set(eventId, standings);
		const forget = () => recentStandings.delete(eventId);
		standings.catch(forget);
		setTimeout(forget, STANDINGS_TTL_MS).unref();
	}
	return standings;
}

/** The signed-in user on an endpoint that also works without signing in */
async function optionalUserId(request: FastifyRequest): Promise<string | null> {
	try {
		const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
		return session?.user.id ?? null;
	} catch {
		return null;
	}
}

const referralRoutes: FastifyPluginAsync = async fastify => {
	// 自己在活動的推薦碼，第一次取得時建立
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/events/:id/referral",
		{
			preHandler: requireAuth,
			schema: publicReferralSchemas.getMyReferral
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.referrals.get_my_referral", {
				attributes: {
					"event.lookup_id": request.params.id
				}
			});

			try {
				const userId = request.user!.id;
				span.setAttribute("user.id", userId);

				const event = await findEvent(request.params.id);
				if (!event) {
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Event not found" });
					const { response, statusCode } = notFoundResponse("活動不存在或已關閉");
					return reply.code(statusCode).send(response);
				}
				span.setAttribute("event.id", event.id);

				const { salePhase } = getEventSaleStatus(event, event.tickets, new Date());
				const hasTicket = await userHasTicket(userId, event.id);
				span.setAttribute("event.sale_phase", salePhase);
				span.setAttribute("user.has_ticket", hasTicket);

				if (!canViewReferralCode(salePhase, hasTicket)) {
					span.setStatus({ code: SpanStatusCode.OK });
					return successResponse({ available: false, hasTicket, referralCode: null, referralLink: null });
				}

				span.addEvent("referral.get_or_create");
				const referral = await getOrCreateReferral(userId, event.id);
				span.setAttribute("referral.id", referral.id);

				if (!referral.isActive) {
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Referral is inactive" });
					const { response, statusCode } = notFoundResponse("推薦碼已停用");
					return reply.code(statusCode).send(response);
				}

				span.setStatus({ code: SpanStatusCode.OK });
				return successResponse({ available: true, hasTicket, referralCode: referral.code, referralLink: buildReferralLink(event, referral.code) });
			} catch (error) {
				componentLogger.error({ error }, "Get my referral error");
				span.recordException(error as Error);
				span.setStatus({ code: SpanStatusCode.ERROR, message: "Failed to get referral code" });
				const { response, statusCode } = errorResponse("INTERNAL_ERROR", "獲取推薦碼失敗", null, 500);
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 自己在活動的推薦成果，合併本人所有的推薦碼
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/events/:id/referral/stats",
		{
			preHandler: requireAuth,
			schema: publicReferralSchemas.getMyReferralStats
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.referrals.get_my_referral_stats", {
				attributes: {
					"event.lookup_id": request.params.id
				}
			});

			try {
				const userId = request.user!.id;
				span.setAttribute("user.id", userId);

				const event = await findEvent(request.params.id);
				if (!event) {
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Event not found" });
					const { response, statusCode } = notFoundResponse("活動不存在或已關閉");
					return reply.code(statusCode).send(response);
				}
				span.setAttribute("event.id", event.id);

				const stats = await getPersonalStats(userId, event.id);
				span.setAttribute("referral.total_count", stats.totalReferrals);
				span.setAttribute("referral.successful_count", stats.successfulReferrals);

				span.setStatus({ code: SpanStatusCode.OK });
				return successResponse(stats);
			} catch (error) {
				componentLogger.error({ error }, "Get my referral stats error");
				span.recordException(error as Error);
				span.setStatus({ code: SpanStatusCode.ERROR, message: "Failed to get referral stats" });
				const { response, statusCode } = errorResponse("INTERNAL_ERROR", "獲取推薦統計失敗", null, 500);
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 帳號在活動的推薦來源，報名表單用它帶入推薦碼
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/events/:id/referral-source",
		{
			preHandler: requireAuth,
			schema: publicReferralSchemas.getReferralSource
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.referrals.get_referral_source", {
				attributes: {
					"event.lookup_id": request.params.id
				}
			});

			try {
				const userId = request.user!.id;
				span.setAttribute("user.id", userId);

				const event = await findEvent(request.params.id);
				if (!event) {
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Event not found" });
					const { response, statusCode } = notFoundResponse("活動不存在或已關閉");
					return reply.code(statusCode).send(response);
				}
				span.setAttribute("event.id", event.id);

				const source = await getReferralSource(userId, event.id);
				span.setAttribute("referral_source.found", source !== null);

				span.setStatus({ code: SpanStatusCode.OK });
				return successResponse({ referralCode: source?.code ?? null, referrerName: source?.referrerName ?? null });
			} catch (error) {
				componentLogger.error({ error }, "Get referral source error");
				span.recordException(error as Error);
				span.setStatus({ code: SpanStatusCode.ERROR, message: "Failed to get referral source" });
				const { response, statusCode } = errorResponse("INTERNAL_ERROR", "獲取推薦來源失敗", null, 500);
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 更新推薦來源，後來的推薦碼會取代先前的；不能用的碼不會影響已經存下的來源
	fastify.withTypeProvider<ZodTypeProvider>().put(
		"/events/:id/referral-source",
		{
			preHandler: requireAuth,
			schema: publicReferralSchemas.updateReferralSource
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.referrals.update_referral_source", {
				attributes: {
					"event.lookup_id": request.params.id,
					"referral.code": request.body.code
				}
			});

			try {
				const userId = request.user!.id;
				span.setAttribute("user.id", userId);

				const event = await findEvent(request.params.id);
				if (!event) {
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Event not found" });
					const { response, statusCode } = notFoundResponse("活動不存在或已關閉");
					return reply.code(statusCode).send(response);
				}
				span.setAttribute("event.id", event.id);

				const { error, referral } = await findUsableReferral(request.body.code, event.id, userId);
				if (error) {
					span.addEvent("referral_code.invalid", { "referral_code.error": error });
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Invalid referral code" });
					const { response, statusCode } = validationErrorResponse(REFERRAL_CODE_ERRORS[error]);
					return reply.code(statusCode).send(response);
				}
				span.setAttribute("referral.id", referral.id);

				await saveReferralSource(userId, event.id, referral.id);

				span.setStatus({ code: SpanStatusCode.OK });
				return successResponse({ referralCode: referral.code, referrerName: referral.referrerName }, "推薦來源已更新");
			} catch (error) {
				componentLogger.error({ error }, "Update referral source error");
				span.recordException(error as Error);
				span.setStatus({ code: SpanStatusCode.ERROR, message: "Failed to update referral source" });
				const { response, statusCode } = errorResponse("INTERNAL_ERROR", "更新推薦來源失敗", null, 500);
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 獲取專屬推薦連結（舊版前端使用，新的是 /events/:id/referral）
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/registrations/:regId/referral-link",
		{
			preHandler: requireAuth,
			schema: publicReferralSchemas.getReferralLink
		},
		async (request, reply) => {
			const { regId } = request.params;
			const maskedRegId = regId.length > 6 ? `${regId.slice(0, 6)}...` : regId;

			const span = tracer.startSpan("route.referrals.get_referral_link", {
				attributes: {
					"registration.id.masked": maskedRegId
				}
			});

			try {
				const userId = request.user!.id;

				span.addEvent("referral.fetch_registration");
				const registration = await findOwnTicket(regId, userId);

				if (!registration) {
					span.setStatus({
						code: SpanStatusCode.ERROR,
						message: "Registration not found or not confirmed"
					});
					const { response, statusCode } = notFoundResponse("找不到符合的報名記錄");
					return reply.code(statusCode).send(response);
				}

				span.setAttribute("event.id", registration.event.id);
				span.addEvent("referral.get_or_create");

				const referral = await getOrCreateReferral(userId, registration.event.id);

				if (!referral.isActive) {
					span.setStatus({
						code: SpanStatusCode.ERROR,
						message: "Referral is inactive"
					});
					const { response, statusCode } = notFoundResponse("推薦碼已停用");
					return reply.code(statusCode).send(response);
				}

				span.setAttribute("referral.id", referral.id);
				span.setAttribute("referral.code", referral.code);
				span.setStatus({ code: SpanStatusCode.OK });

				return successResponse({
					id: referral.id,
					referralLink: buildReferralLink(registration.event, referral.code),
					referralCode: referral.code,
					eventId: referral.eventId
				});
			} catch (error) {
				componentLogger.error({ error }, "Get referral link error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get referral link"
				});
				const { response, statusCode } = errorResponse("INTERNAL_ERROR", "獲取推薦連結失敗", null, 500);
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 獲取個人推薦統計（舊版前端使用，新的是 /events/:id/referral/stats）
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/registrations/referral-stats/:regId",
		{
			preHandler: requireAuth,
			schema: publicReferralSchemas.getReferralStats
		},
		async (request, reply) => {
			const { regId } = request.params;
			const maskedRegId = regId.length > 6 ? `${regId.slice(0, 6)}...` : regId;

			const span = tracer.startSpan("route.referrals.get_referral_stats", {
				attributes: {
					"registration.id.masked": maskedRegId
				}
			});

			try {
				const userId = request.user!.id;
				span.setAttribute("user.id", userId);

				span.addEvent("referral.fetch_registration");
				const registration = await findOwnTicket(regId, userId);

				if (!registration) {
					span.setStatus({
						code: SpanStatusCode.ERROR,
						message: "Registration not found or not confirmed"
					});
					const { response, statusCode } = notFoundResponse("找不到符合的報名記錄");
					return reply.code(statusCode).send(response);
				}

				span.addEvent("referral.fetch_usages");
				const stats = await getPersonalStats(userId, registration.event.id);
				span.setAttribute("referral.total_count", stats.totalReferrals);
				span.setAttribute("referral.successful_count", stats.successfulReferrals);

				span.setStatus({ code: SpanStatusCode.OK });

				return successResponse({
					...stats,
					// The frontend requires this object but shows none of it, so the id is the user's own, not their registration's
					referrerInfo: { id: userId, email: maskEmail(registration.email) }
				});
			} catch (error) {
				componentLogger.error({ error }, "Get referral stats error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get referral stats"
				});
				const { response, statusCode } = errorResponse("INTERNAL_ERROR", "獲取推薦統計失敗", null, 500);
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 驗證推薦碼
	fastify.withTypeProvider<ZodTypeProvider>().post(
		"/referrals/validate",
		{
			schema: { ...referralSchemas.validateReferral, tags: ["referrals"] }
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.referrals.validate_referral", {
				attributes: {
					"referral.code": request.body.code,
					"event.id": request.body.eventId
				}
			});

			try {
				const { code, eventId } = request.body;

				span.addEvent("referral.validate");

				const { error, referral } = await findUsableReferral(code, eventId, await optionalUserId(request));
				span.setAttribute("referral.is_valid", !error);

				span.setStatus({ code: SpanStatusCode.OK });

				return successResponse({
					isValid: !error,
					isOwnCode: error === "own",
					referrerName: referral?.referrerName ?? null
				});
			} catch (error) {
				componentLogger.error({ error }, "Validate referral code error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to validate referral code"
				});
				const { response, statusCode } = errorResponse("INTERNAL_ERROR", "驗證推薦碼失敗", null, 500);
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 獲取推薦排行榜（公開）
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/referrals/ranking",
		{
			schema: publicReferralSchemas.getReferralRanking
		},
		async (request, reply) => {
			const { eventId, limit = 50 } = request.query;

			const span = tracer.startSpan("route.referrals.get_ranking", {
				attributes: {
					"event.id": eventId,
					"ranking.limit": limit
				}
			});

			try {
				// Get the current user's session (optional - may not be logged in)
				const currentUserId = await optionalUserId(request);

				span.addEvent("referral.fetch_rankings");

				const standings = await getRecentStandings(eventId);
				const ranked = standings.filter(isRanked);

				span.setAttribute("ranking.total_participants", ranked.length);

				// Helper function to censor name
				const censorName = (name: string, isCurrentUser: boolean): string => {
					if (isCurrentUser) return name;
					if (!name || name.length === 0) return "***";
					if (name.length === 1) return name[0] + "**";
					if (name.length === 2) return name[0] + "*";
					// For longer names, show first and last character
					return name[0] + "*".repeat(Math.min(name.length - 2, 3)) + name[name.length - 1];
				};

				// Build rankings array
				const rankings = ranked.slice(0, limit).map(({ userId, name, referralCount }, index) => {
					const isCurrentUser = userId === currentUserId;
					return {
						rank: index + 1,
						censoredName: censorName(name || "匿名", isCurrentUser),
						referralCount,
						isCurrentUser
					};
				});

				// Someone without a ticket has no rank, but still gets to see what they have collected
				const currentUserIndex = ranked.findIndex(({ userId }) => userId === currentUserId);
				const currentUser = currentUserId && {
					referralCount: standings.find(({ userId }) => userId === currentUserId)?.referralCount ?? 0,
					hasTicket: await userHasTicket(currentUserId, eventId)
				};

				span.setStatus({ code: SpanStatusCode.OK });

				return successResponse({
					rankings,
					currentUserRank: currentUserIndex === -1 ? null : currentUserIndex + 1,
					currentUserReferralCount: currentUser ? currentUser.referralCount : null,
					currentUserHasTicket: currentUser ? currentUser.hasTicket : null,
					totalParticipants: ranked.length
				});
			} catch (error) {
				componentLogger.error({ error }, "Get referral ranking error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get referral ranking"
				});
				const { response, statusCode } = errorResponse("INTERNAL_ERROR", "獲取推薦排行榜失敗", null, 500);
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);
};

export default referralRoutes;
