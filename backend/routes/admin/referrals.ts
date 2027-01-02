import { SpanStatusCode } from "@opentelemetry/api";
import type { ReferralTreeNode } from "@sitcontix/types";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";

import prisma from "#config/database";
import type { Prisma } from "#prisma/generated/prisma/client";
import { tracer } from "#lib/tracing";
import { requireEventAccess, requireEventAccessViaEventBody, requireEventAccessViaRegistrationId, requireEventListAccess } from "#middleware/auth";
import { adminEventReferralSchemas, adminReferralSchemas, IdParamSchema } from "#schemas";
import { logger } from "#utils/logger";
import { getReferralStandings, isRanked } from "#utils/referral";
import { drawCandidates, generateDrawSeed } from "#utils/referral-draw";
import { getCountedReferrals } from "#utils/referrer";
import { notFoundResponse, serverErrorResponse, successResponse, validationErrorResponse } from "#utils/response";

const componentLogger = logger.child({ component: "admin/referrals" });

const TOP_COUNT = 10;
/** Keeps a very long chain of referrals from exhausting the stack while the response is serialized */
const MAX_TREE_DEPTH = 100;

const eventNotFound = () => notFoundResponse("活動不存在");

/**
 * The events a request for statistics covers: the given one, or else every event the user may manage (`allowed`, where
 * undefined means all). Returns null when the given event doesn't exist or is not theirs.
 */
async function coveredEventIds(eventId: string | undefined, allowed: string[] | undefined): Promise<string[] | null> {
	const events = await prisma.event.findMany({
		where: { AND: [eventId === undefined ? {} : { id: eventId }, allowed === undefined ? {} : { id: { in: allowed } }] },
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		select: { id: true }
	});
	return eventId !== undefined && events.length === 0 ? null : events.map(({ id }) => id);
}

const getStandingsOf = async (eventIds: string[]) => (await Promise.all(eventIds.map(async eventId => (await getReferralStandings(eventId)).map(standing => ({ ...standing, eventId }))))).flat();

/** Everyone in the ranking of an event, best first, or null when the event doesn't exist */
async function getRankedReferrers(eventId: string) {
	const event = await prisma.event.findUnique({ where: { id: eventId }, select: { id: true } });
	return event && (await getReferralStandings(eventId)).filter(isRanked);
}

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const group = groups.get(keyOf(item));
		if (group) group.push(item);
		else groups.set(keyOf(item), [item]);
	}
	return groups;
}

const percentage = (part: number, total: number): number => (total > 0 ? Math.round((part / total) * 100 * 100) / 100 : 0);

const adminReferralsRoutes: FastifyPluginAsync = async (fastify, _options) => {
	// 推薦機制總覽統計
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/referrals/overview",
		{
			preHandler: requireEventListAccess("referrals:view"),
			schema: adminEventReferralSchemas.getReferralOverview
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.referrals.overview");

			try {
				span.addEvent("referrals.fetching_stats");

				const eventIds = await coveredEventIds(request.query.eventId, request.userEventPermissions);
				if (!eventIds) {
					const { response, statusCode } = eventNotFound();
					return reply.code(statusCode).send(response);
				}

				const [standings, totalRegistrations] = await Promise.all([getStandingsOf(eventIds), prisma.registration.count({ where: { eventId: { in: eventIds } } })]);
				const referrers = standings.filter(({ referralCount }) => referralCount > 0);
				const totalReferrals = referrers.reduce((sum, { referralCount }) => sum + referralCount, 0);
				const conversionRate = percentage(totalReferrals, totalRegistrations);

				// Codes belong to an event, so someone who referred people to two events is listed once for each
				const topReferrers = standings
					.filter(isRanked)
					.sort((a, b) => b.referralCount - a.referralCount)
					.slice(0, TOP_COUNT);

				span.setAttribute("referrals.total_count", totalReferrals);
				span.setAttribute("referrals.conversion_rate", conversionRate);
				span.setAttribute("referrals.top_referrers_count", topReferrers.length);
				span.setStatus({ code: SpanStatusCode.OK });

				return successResponse({
					totalReferrals,
					uniqueReferrers: new Set(referrers.map(({ userId }) => userId)).size,
					conversionRate,
					topReferrers
				});
			} catch (error) {
				componentLogger.error({ error }, "Get referral overview error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get referral overview"
				});
				const { response, statusCode } = serverErrorResponse("取得推薦統計失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 推薦排行榜
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/referrals/leaderboard",
		{
			preHandler: requireEventAccess("referrals:view"),
			schema: adminEventReferralSchemas.getReferralLeaderboard
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.referrals.leaderboard", {
				attributes: {
					"event.id": request.query.eventId,
					"referrals.leaderboard.limit": request.query.limit
				}
			});

			try {
				const { eventId, page, limit } = request.query;

				span.addEvent("referrals.fetching_leaderboard");

				const ranked = await getRankedReferrers(eventId);
				if (!ranked) {
					const { response, statusCode } = eventNotFound();
					return reply.code(statusCode).send(response);
				}

				const leaderboard = ranked.map((referrer, index) => ({ ...referrer, rank: index + 1 })).slice((page - 1) * limit, page * limit);

				span.setAttribute("referrals.leaderboard.count", leaderboard.length);
				span.addEvent("referrals.leaderboard_fetched");
				span.setStatus({ code: SpanStatusCode.OK });
				return successResponse(leaderboard);
			} catch (error) {
				componentLogger.error({ error }, "Get referral leaderboard error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get referral leaderboard"
				});
				const { response, statusCode } = serverErrorResponse("取得推薦排行榜失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 獲取推薦擴譜圖數據
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/referrals/tree/:id",
		{
			preHandler: requireEventAccessViaRegistrationId("referrals:view"),
			schema: { ...adminReferralSchemas.getReferralTree, params: IdParamSchema }
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.referrals.tree", {
				attributes: {
					"referrals.tree.registration_id": request.params.id
				}
			});

			try {
				span.addEvent("referrals.fetching_tree");

				const registration = await prisma.registration.findUnique({
					where: { id: request.params.id },
					select: { id: true, userId: true, eventId: true, email: true, createdAt: true, user: { select: { name: true } } }
				});

				if (!registration) {
					span.addEvent("referrals.registration_not_found");
					const { response, statusCode } = notFoundResponse("找不到指定的報名記錄");
					return reply.code(statusCode).send(response);
				}

				span.setAttribute("event.id", registration.eventId);
				span.addEvent("referrals.building_tree");

				const [standings, referrals] = await Promise.all([getReferralStandings(registration.eventId), getCountedReferrals([registration.eventId])]);
				const codes = new Map(standings.map(({ userId, code }) => [userId, code]));
				const referralsByReferrer = groupBy(referrals, ({ referrerId }) => referrerId);

				// People can have used each other's codes, so someone can come up again further down. They are listed there too,
				// but only expanded the first time.
				const expanded = new Set<string>();
				const buildTree = ({ id, userId, email, createdAt, user }: Omit<typeof registration, "eventId">, depth: number): ReferralTreeNode => {
					const expand = depth < MAX_TREE_DEPTH && !expanded.has(userId);
					if (expand) expanded.add(userId);
					return {
						id,
						email,
						name: user.name || "Unknown",
						referralCode: codes.get(userId),
						createdAt,
						children: expand ? (referralsByReferrer.get(userId) ?? []).map(referral => buildTree(referral.registration, depth + 1)) : []
					};
				};
				const tree = buildTree(registration, 0);

				span.addEvent("referrals.tree_built");
				span.setStatus({ code: SpanStatusCode.OK });

				return successResponse(tree);
			} catch (error) {
				componentLogger.error({ error }, "Get referral tree error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get referral tree"
				});
				const { response, statusCode } = serverErrorResponse("取得推薦擴譜圖失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 獲取達標推薦者名單
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/referrals/qualified",
		{
			preHandler: requireEventAccess("referrals:view"),
			schema: adminEventReferralSchemas.getQualifiedReferrers
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.referrals.qualified", {
				attributes: {
					"event.id": request.query.eventId,
					"referrals.qualified.min_referrals": request.query.minReferrals
				}
			});

			try {
				const { eventId, minReferrals } = request.query;

				span.addEvent("referrals.fetching_qualified");

				const ranked = await getRankedReferrers(eventId);
				if (!ranked) {
					const { response, statusCode } = eventNotFound();
					return reply.code(statusCode).send(response);
				}

				const qualified = ranked.filter(({ referralCount }) => referralCount >= minReferrals);

				span.setAttribute("referrals.qualified.total_count", ranked.length);
				span.setAttribute("referrals.qualified.filtered_count", qualified.length);
				span.addEvent("referrals.qualified_filtered");
				span.setStatus({ code: SpanStatusCode.OK });
				return successResponse(qualified);
			} catch (error) {
				componentLogger.error({ error }, "Get qualified referrers error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get qualified referrers"
				});
				const { response, statusCode } = serverErrorResponse("取得達標推薦者名單失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 從達標者中隨機抽選
	fastify.withTypeProvider<ZodTypeProvider>().post(
		"/referrals/draw",
		{
			preHandler: requireEventAccessViaEventBody("referrals:draw"),
			schema: adminEventReferralSchemas.drawReferrers
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.referrals.draw", {
				attributes: {
					"event.id": request.body.eventId,
					"referrals.draw.min_referrals": request.body.minReferrals,
					"referrals.draw.count": request.body.drawCount
				}
			});

			try {
				const { eventId, minReferrals, drawCount, seed = generateDrawSeed() } = request.body;

				span.addEvent("referrals.fetching_candidates");

				const ranked = await getRankedReferrers(eventId);
				if (!ranked) {
					const { response, statusCode } = eventNotFound();
					return reply.code(statusCode).send(response);
				}

				const eligible = ranked.filter(({ referralCount }) => referralCount >= minReferrals);
				span.setAttribute("referrals.draw.eligible_count", eligible.length);

				if (eligible.length === 0) {
					span.addEvent("referrals.no_eligible_candidates");
					const { response, statusCode } = validationErrorResponse("沒有符合條件的推薦者");
					return reply.code(statusCode).send(response);
				}

				span.addEvent("referrals.performing_draw");
				const drawResults = drawCandidates(eligible, drawCount, seed).map((referrer, index) => ({ ...referrer, rank: index + 1 }));

				span.setAttribute("referrals.draw.actual_count", drawResults.length);
				span.addEvent("referrals.draw_completed");
				span.setStatus({ code: SpanStatusCode.OK });

				return successResponse({ drawResults, drawCount: drawResults.length, eligibleCount: eligible.length, seed });
			} catch (error) {
				componentLogger.error({ error }, "Draw referrers error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to draw referrers"
				});
				const { response, statusCode } = serverErrorResponse("抽選推薦者失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// 推薦統計報表
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/referrals/stats",
		{
			preHandler: requireEventListAccess("referrals:view"),
			schema: adminEventReferralSchemas.getReferralStats
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.referrals.stats");

			try {
				const { eventId, startDate, endDate } = request.query;

				const eventIds = await coveredEventIds(eventId, request.userEventPermissions);
				if (!eventIds) {
					const { response, statusCode } = eventNotFound();
					return reply.code(statusCode).send(response);
				}

				const dateFilter: Prisma.DateTimeFilter = {};
				if (startDate) dateFilter.gte = new Date(startDate);
				if (endDate) dateFilter.lte = new Date(endDate);

				span.addEvent("referrals.fetching_usage_data");

				const [referrals, standings] = await Promise.all([getCountedReferrals(eventIds, dateFilter), getStandingsOf(eventIds)]);

				span.setAttribute("referrals.stats.usage_count", referrals.length);
				span.addEvent("referrals.calculating_daily_stats");

				const dailyStats: Record<string, number> = {};
				referrals.forEach(({ usedAt }) => {
					const date = usedAt.toISOString().split("T")[0];
					dailyStats[date] = (dailyStats[date] || 0) + 1;
				});

				const dailyStatsArray = Object.entries(dailyStats)
					.map(([date, count]) => ({
						date,
						count
					}))
					.sort((a, b) => a.date.localeCompare(b.date));

				span.addEvent("referrals.fetching_registration_count");

				const totalRegistrations = await prisma.registration.count({
					where: {
						eventId: { in: eventIds },
						createdAt: dateFilter
					}
				});

				const conversionRate = percentage(referrals.length, totalRegistrations);

				span.setAttribute("referrals.stats.total_registrations", totalRegistrations);
				span.setAttribute("referrals.stats.conversion_rate", conversionRate);

				const conversionFunnel = [
					{ stage: "總報名數", count: totalRegistrations },
					{ stage: "使用推薦碼", count: referrals.length },
					{ stage: "轉換率", count: `${conversionRate}%` }
				];

				span.addEvent("referrals.calculating_top_sources");

				// Per person and event, whichever of their codes was used. The label shows the code they see themselves.
				const referralsByReferrer = groupBy(referrals, ({ eventId, referrerId }) => `${eventId}:${referrerId}`);
				const topSources = standings
					.map(({ eventId, userId, name, code }) => ({ source: `${name} (${code})`, count: referralsByReferrer.get(`${eventId}:${userId}`)?.length ?? 0 }))
					.filter(({ count }) => count > 0)
					.sort((a, b) => b.count - a.count)
					.slice(0, TOP_COUNT);

				span.setAttribute("referrals.stats.top_sources_count", topSources.length);
				span.addEvent("referrals.stats_calculated");
				span.setStatus({ code: SpanStatusCode.OK });

				return successResponse({
					dailyStats: dailyStatsArray,
					conversionFunnel,
					topSources
				});
			} catch (error) {
				componentLogger.error({ error }, "Get referral stats error");
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get referral stats"
				});
				const { response, statusCode } = serverErrorResponse("取得推薦統計報表失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);
};

export default adminReferralsRoutes;
