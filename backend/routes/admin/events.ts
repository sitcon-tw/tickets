import { SpanStatusCode } from "@opentelemetry/api";
import { LocalizedTextSchema, type Event } from "@sitcontix/types";
import type { FastifyPluginAsync } from "fastify";

import prisma from "#config/database";
import type { Event as EventRow, Prisma } from "#prisma/generated/prisma/client";
import { tracer } from "#lib/tracing";
import { requireEventAccess, requireEventListAccess, requirePermission } from "#middleware/auth";
import { eventSchemas } from "#schemas";
import { isUniqueConstraintError } from "#utils/prisma-errors";
import { conflictResponse, notFoundResponse, successResponse, validationErrorResponse } from "#utils/response";
import { sanitizeObject } from "#utils/sanitize";
import type { ZodTypeProvider } from "fastify-type-provider-zod";

const PRE_REGISTRATION_AFTER_START = "提前註冊開始時間必須早於活動開始時間";

const isSlugConflict = (error: unknown) => isUniqueConstraintError(error, "slug");

/** Map an event row to the API shape, validating the localized JSON columns */
const toEvent = (row: EventRow): Event => ({
	id: row.id,
	slug: row.slug,
	name: LocalizedTextSchema.parse(row.name),
	description: LocalizedTextSchema.nullable().parse(row.description),
	plainDescription: LocalizedTextSchema.nullable().parse(row.plainDescription),
	locationText: LocalizedTextSchema.nullable().parse(row.locationText),
	mapLink: row.mapLink,
	startDate: row.startDate,
	endDate: row.endDate,
	editDeadline: row.editDeadline,
	preRegistrationStart: row.preRegistrationStart,
	ogImage: row.ogImage,
	favicon: row.favicon,
	landingPage: row.landingPage,
	googleSheetsUrl: row.googleSheetsUrl,
	isActive: row.isActive,
	hideEvent: row.hideEvent,
	useOpass: row.useOpass,
	opassEventId: row.opassEventId,
	theme: row.theme,
	createdAt: row.createdAt,
	updatedAt: row.updatedAt
});

const adminEventsRoutes: FastifyPluginAsync = async (fastify, _options) => {
	// Create new event
	fastify.withTypeProvider<ZodTypeProvider>().post(
		"/events",
		{
			preHandler: requirePermission("events:create"),
			schema: { ...eventSchemas.createEvent, tags: ["admin/events"] }
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.events.create");

			try {
				const rawBody = request.body;

				const sanitizedBody = sanitizeObject(rawBody, true);
				const { name, description, plainDescription, startDate, endDate, editDeadline, preRegistrationStart, locationText, mapLink, ogImage, favicon, hideEvent, useOpass, opassEventId, theme } =
					sanitizedBody;
				const slug = sanitizedBody.slug || null;

				const start = new Date(startDate);
				const end = new Date(endDate);

				if (isNaN(start.getTime()) || isNaN(end.getTime())) {
					const { response, statusCode } = validationErrorResponse("無效的日期格式");
					return reply.code(statusCode).send(response);
				}

				if (start >= end) {
					const { response, statusCode } = validationErrorResponse("開始時間必須早於結束時間");
					return reply.code(statusCode).send(response);
				}

				let editDeadlineDate: Date | null = null;
				if (editDeadline) {
					editDeadlineDate = new Date(editDeadline);
					if (isNaN(editDeadlineDate.getTime())) {
						const { response, statusCode } = validationErrorResponse("無效的編輯截止日期格式");
						return reply.code(statusCode).send(response);
					}
					if (editDeadlineDate >= start) {
						const { response, statusCode } = validationErrorResponse("編輯截止時間必須早於活動開始時間");
						return reply.code(statusCode).send(response);
					}
				}

				if (preRegistrationStart && preRegistrationStart >= start) {
					const { response, statusCode } = validationErrorResponse(PRE_REGISTRATION_AFTER_START);
					return reply.code(statusCode).send(response);
				}

				if (slug && (await prisma.event.findUnique({ where: { slug }, select: { id: true } }))) {
					const { response, statusCode } = conflictResponse("此網址代稱已被其他活動使用");
					return reply.code(statusCode).send(response);
				}

				span.addEvent("event.creating");

				const createdEvent = await prisma.event.create({
					data: {
						slug,
						name,
						description,
						plainDescription,
						startDate: start,
						endDate: end,
						editDeadline: editDeadlineDate,
						preRegistrationStart,
						locationText,
						mapLink,
						ogImage,
						favicon,
						isActive: true,
						...(hideEvent !== undefined && { hideEvent }),
						...(useOpass !== undefined && { useOpass }),
						...(opassEventId !== undefined && { opassEventId }),
						...(theme !== undefined && { theme })
					}
				});

				span.setAttribute("event.id", createdEvent.id);
				span.addEvent("event.created");

				// Users limited to specific events would otherwise lose sight of the event they just created
				if (request.access && !request.access.allEvents && request.user) {
					await prisma.user.update({
						where: { id: request.user.id },
						data: { permissions: JSON.stringify([...request.access.eventIds, createdEvent.id]) }
					});
				}

				const event = toEvent(createdEvent);

				span.setStatus({ code: SpanStatusCode.OK });
				return reply.code(201).send(successResponse(event, "活動創建成功"));
			} catch (error) {
				if (isSlugConflict(error)) {
					const { response, statusCode } = conflictResponse("此網址代稱已被其他活動使用");
					return reply.code(statusCode).send(response);
				}
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to create event"
				});
				throw error;
			} finally {
				span.end();
			}
		}
	);

	// Get event by ID - admin and eventAdmin (for their events) can access
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/events/:id",
		{
			preHandler: requireEventAccess("events:view"),
			schema: { ...eventSchemas.getEvent, tags: ["admin/events"] }
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.events.get", {
				attributes: {
					"event.id": request.params.id
				}
			});

			try {
				const { id } = request.params;

				span.addEvent("event.fetching");

				const eventData = await prisma.event.findUnique({
					where: { id },
					include: {
						tickets: {
							where: { isActive: true },
							orderBy: { createdAt: "asc" }
						},
						_count: {
							select: {
								registrations: true
							}
						}
					}
				});

				if (!eventData) {
					span.addEvent("event.not_found");
					const { response, statusCode } = notFoundResponse("活動不存在");
					return reply.code(statusCode).send(response);
				}

				const event = toEvent(eventData);

				span.setAttribute("event.tickets_count", eventData.tickets?.length || 0);
				span.setAttribute("event.registrations_count", eventData._count?.registrations || 0);
				span.setStatus({ code: SpanStatusCode.OK });

				return reply.send(successResponse(event));
			} catch (error) {
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get event"
				});
				throw error;
			} finally {
				span.end();
			}
		}
	);

	// Update event - admin and eventAdmin (for their events) can update
	fastify.withTypeProvider<ZodTypeProvider>().put(
		"/events/:id",
		{
			preHandler: requireEventAccess("events:update"),
			schema: eventSchemas.updateEvent
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.events.update", {
				attributes: {
					"event.id": request.params.id
				}
			});

			try {
				const { id } = request.params;
				const updateData = request.body;

				span.addEvent("event.fetching_existing");

				const existingEvent = await prisma.event.findUnique({
					where: { id }
				});

				if (!existingEvent) {
					span.addEvent("event.not_found");
					const { response, statusCode } = notFoundResponse("活動不存在");
					return reply.code(statusCode).send(response);
				}

				if (updateData.startDate || updateData.endDate) {
					const startDate = updateData.startDate ? new Date(updateData.startDate) : existingEvent.startDate;
					const endDate = updateData.endDate ? new Date(updateData.endDate) : existingEvent.endDate;

					if (updateData.startDate && isNaN(new Date(updateData.startDate).getTime())) {
						const { response, statusCode } = validationErrorResponse("無效的開始日期格式");
						return reply.code(statusCode).send(response);
					}

					if (updateData.endDate && isNaN(new Date(updateData.endDate).getTime())) {
						const { response, statusCode } = validationErrorResponse("無效的結束日期格式");
						return reply.code(statusCode).send(response);
					}

					if (startDate >= endDate) {
						const { response, statusCode } = validationErrorResponse("開始時間必須早於結束時間");
						return reply.code(statusCode).send(response);
					}
				}

				// Validate editDeadline if provided (must be before startDate)
				if (updateData.editDeadline !== undefined) {
					if (updateData.editDeadline !== null) {
						const editDeadlineDate = new Date(updateData.editDeadline);
						if (isNaN(editDeadlineDate.getTime())) {
							const { response, statusCode } = validationErrorResponse("無效的編輯截止日期格式");
							return reply.code(statusCode).send(response);
						}
						const startDate = updateData.startDate ? new Date(updateData.startDate) : existingEvent.startDate;
						if (editDeadlineDate >= startDate) {
							const { response, statusCode } = validationErrorResponse("編輯截止時間必須早於活動開始時間");
							return reply.code(statusCode).send(response);
						}
					}
				}

				// Also when only the start of the event moves
				const preRegistrationStart = updateData.preRegistrationStart === undefined ? existingEvent.preRegistrationStart : updateData.preRegistrationStart;
				if (preRegistrationStart && preRegistrationStart >= (updateData.startDate ?? existingEvent.startDate)) {
					const { response, statusCode } = validationErrorResponse(PRE_REGISTRATION_AFTER_START);
					return reply.code(statusCode).send(response);
				}

				// "" clears the slug; the unique index treats "" as a real value, so store null instead
				const { slug: rawSlug, ...restUpdateData } = updateData;
				const slugUpdate = rawSlug === undefined ? undefined : rawSlug || null;

				if (slugUpdate && slugUpdate !== existingEvent.slug) {
					const slugOwner = await prisma.event.findUnique({ where: { slug: slugUpdate }, select: { id: true } });
					if (slugOwner && slugOwner.id !== id) {
						const { response, statusCode } = conflictResponse("此網址代稱已被其他活動使用");
						return reply.code(statusCode).send(response);
					}
				}

				const updatePayload: Prisma.EventUpdateInput = {
					...restUpdateData,
					...(slugUpdate !== undefined && { slug: slugUpdate }),
					...(updateData.startDate && { startDate: new Date(updateData.startDate) }),
					...(updateData.endDate && { endDate: new Date(updateData.endDate) }),
					...(updateData.editDeadline !== undefined && {
						editDeadline: updateData.editDeadline ? new Date(updateData.editDeadline) : null
					}),
					updatedAt: new Date()
				};

				span.addEvent("event.updating");

				const updatedEvent = await prisma.event.update({
					where: { id },
					data: updatePayload
				});

				span.addEvent("event.updated");

				const event = toEvent(updatedEvent);

				span.setStatus({ code: SpanStatusCode.OK });
				return reply.send(successResponse(event, "活動更新成功"));
			} catch (error) {
				if (isSlugConflict(error)) {
					const { response, statusCode } = conflictResponse("此網址代稱已被其他活動使用");
					return reply.code(statusCode).send(response);
				}
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to update event"
				});
				throw error;
			} finally {
				span.end();
			}
		}
	);

	// Delete event - only admin can delete events
	fastify.withTypeProvider<ZodTypeProvider>().delete(
		"/events/:id",
		{
			preHandler: requireEventAccess("events:delete"),
			schema: eventSchemas.deleteEvent
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.events.delete", {
				attributes: {
					"event.id": request.params.id
				}
			});

			try {
				const { id } = request.params;

				span.addEvent("event.checking_registrations");

				const existingEvent = await prisma.event.findUnique({
					where: { id },
					include: {
						_count: {
							select: { registrations: true }
						}
					}
				});

				if (!existingEvent) {
					span.addEvent("event.not_found");
					const { response, statusCode } = notFoundResponse("活動不存在");
					return reply.code(statusCode).send(response);
				}

				span.setAttribute("event.registrations_count", existingEvent._count.registrations);

				if (existingEvent._count.registrations > 0) {
					span.addEvent("event.has_registrations");
					const { response, statusCode } = conflictResponse("無法刪除已有報名的活動");
					return reply.code(statusCode).send(response);
				}

				span.addEvent("event.deleting");

				await prisma.event.delete({
					where: { id }
				});

				span.addEvent("event.deleted");
				span.setStatus({ code: SpanStatusCode.OK });

				return reply.send(successResponse(null, "活動刪除成功"));
			} catch (error) {
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to delete event"
				});
				throw error;
			} finally {
				span.end();
			}
		}
	);

	// List events - admin sees all, eventAdmin sees only their assigned events
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/events",
		{
			preHandler: requireEventListAccess("events:view"),
			schema: { ...eventSchemas.listEvents, tags: ["admin/events"] }
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.events.list", {
				attributes: {
					"events.filter.is_active": request.query.isActive !== undefined,
					"events.has_user_permissions": !!(request.userEventPermissions && request.userEventPermissions.length > 0)
				}
			});

			try {
				const { isActive } = request.query;

				const whereClause: Prisma.EventWhereInput = {};
				if (isActive !== undefined) {
					whereClause.isActive = isActive;
				}

				// undefined = may manage every event; an empty list means the user has no events at all
				if (request.userEventPermissions) {
					whereClause.id = { in: request.userEventPermissions };
					span.setAttribute("events.user_permissions_count", request.userEventPermissions.length);
				}

				span.addEvent("events.fetching");

				const rawEvents = await prisma.event.findMany({
					where: whereClause,
					include: {
						_count: {
							select: {
								registrations: true,
								tickets: true
							}
						}
					},
					orderBy: { createdAt: "desc" }
				});

				span.setAttribute("events.count", rawEvents.length);
				span.addEvent("events.fetched");

				const events = rawEvents.map(event => {
					return {
						...event,
						name: LocalizedTextSchema.parse(event.name),
						description: LocalizedTextSchema.nullable().parse(event.description),
						plainDescription: LocalizedTextSchema.nullable().parse(event.plainDescription),
						locationText: LocalizedTextSchema.nullable().parse(event.locationText),
						startDate: event.startDate,
						endDate: event.endDate,
						editDeadline: event.editDeadline ?? null,
						createdAt: event.createdAt,
						updatedAt: event.updatedAt
					};
				});

				span.setStatus({ code: SpanStatusCode.OK });
				return reply.send(successResponse(events));
			} catch (error) {
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to list events"
				});
				throw error;
			} finally {
				span.end();
			}
		}
	);
};

export default adminEventsRoutes;
