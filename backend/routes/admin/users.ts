import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";

import prisma from "#config/database";
import type { Prisma } from "#prisma/generated/prisma/client";
import { exceedsActorAccess, resolveAccess } from "#lib/access";
import { tracer } from "#lib/tracing";
import { requirePermission } from "#middleware/auth";
import { userSchemas } from "#schemas";
import { parseStringList } from "#utils/json";
import { logger } from "#utils/logger";
import { conflictResponse, errorResponse, notFoundResponse, serverErrorResponse, successResponse, validationErrorResponse } from "#utils/response";
import { SpanStatusCode } from "@opentelemetry/api";
import { UserRoleSchema } from "@sitcontix/types";

const componentLogger = logger.child({ component: "admin/users" });

/** A refused edit. The admin page shows the message of this code in place; any other 403 sends people back to the home page. */
const editDeniedResponse = (message: string) => errorResponse("PERMISSION_DENIED", message, null, 403);

const adminUsersRoutes: FastifyPluginAsync = async fastify => {
	// List users
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/users",
		{
			preHandler: requirePermission("users:view"),
			schema: userSchemas.listUsers
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.admin.users.list", {
				attributes: {
					"user.filter.role": request.query.role || "all",
					"user.filter.isActive": request.query.isActive !== undefined ? request.query.isActive : "all"
				}
			});

			try {
				const { role, isActive } = request.query;

				const where: Prisma.UserWhereInput = {};
				if (role) where.role = role;
				if (isActive !== undefined) where.isActive = isActive;

				span.addEvent("database.query.users");

				const users = await prisma.user.findMany({
					where,
					select: {
						id: true,
						name: true,
						email: true,
						emailVerified: true,
						image: true,
						role: true,
						permissions: true,
						roleId: true,
						customRole: { select: { id: true, name: true } },
						isActive: true,
						phoneNumber: true,
						phoneVerified: true,
						createdAt: true,
						updatedAt: true,
						// Never select the one-time code: admins only need the numbers the user verified with
						smsVerifications: {
							select: { id: true, userId: true, phoneNumber: true, verified: true, expiresAt: true, createdAt: true, updatedAt: true }
						}
					},
					orderBy: { createdAt: "desc" }
				});

				span.setAttribute("user.count", users.length);
				span.addEvent("users.transform");

				const usersWithParsedPermissions = users.map(user => ({
					...user,
					role: UserRoleSchema.parse(user.role),
					permissions: parseStringList(user.permissions, "user permissions"),
					phoneVerified: user.phoneVerified ?? false,
					createdAt: user.createdAt,
					updatedAt: user.updatedAt,
					smsVerifications: user.smsVerifications?.map(sms => ({
						...sms,
						expiresAt: sms.expiresAt,
						createdAt: sms.createdAt,
						updatedAt: sms.updatedAt
					}))
				}));

				span.setStatus({ code: SpanStatusCode.OK });
				return reply.send(successResponse(usersWithParsedPermissions));
			} catch (error) {
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to list users"
				});
				componentLogger.error({ error }, "List users error");
				const { response, statusCode } = serverErrorResponse("取得用戶列表失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// Get user by ID
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/users/:id",
		{
			preHandler: requirePermission("users:view"),
			schema: userSchemas.getUser
		},
		async (request, reply) => {
			const { id } = request.params;
			const span = tracer.startSpan("route.admin.users.get", {
				attributes: {
					"user.id": id
				}
			});

			try {
				span.addEvent("database.query.user");

				const user = await prisma.user.findUnique({
					where: { id },
					select: {
						id: true,
						name: true,
						email: true,
						emailVerified: true,
						image: true,
						role: true,
						permissions: true,
						roleId: true,
						customRole: { select: { id: true, name: true } },
						isActive: true,
						phoneNumber: true,
						phoneVerified: true,
						createdAt: true,
						updatedAt: true,
						registrations: {
							select: {
								id: true,
								status: true,
								event: {
									select: { name: true }
								}
							}
						},
						_count: {
							select: {
								sessions: true,
								registrations: true
							}
						}
					}
				});

				if (!user) {
					span.setStatus({ code: SpanStatusCode.OK });
					const { response, statusCode } = notFoundResponse("用戶不存在");
					return reply.code(statusCode).send(response);
				}

				span.setAttribute("user.role", user.role);
				span.setAttribute("user.registrations.count", user._count.registrations);
				span.setAttribute("user.sessions.count", user._count.sessions);

				const userWithParsedPermissions = {
					...user,
					role: UserRoleSchema.parse(user.role),
					permissions: parseStringList(user.permissions, "user permissions"),
					phoneVerified: user.phoneVerified ?? false,
					createdAt: user.createdAt,
					updatedAt: user.updatedAt
				};

				span.setStatus({ code: SpanStatusCode.OK });
				return reply.send(successResponse(userWithParsedPermissions));
			} catch (error) {
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to get user"
				});
				componentLogger.error({ error }, "Get user error");
				const { response, statusCode } = serverErrorResponse("取得用戶詳情失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	// Update user
	fastify.withTypeProvider<ZodTypeProvider>().put(
		"/users/:id",
		{
			preHandler: requirePermission("users:update"),
			schema: userSchemas.updateUser
		},
		async (request, reply) => {
			const { id } = request.params;
			const updateData = request.body;

			const span = tracer.startSpan("route.admin.users.update", {
				attributes: {
					"user.id": id
				}
			});

			try {
				const actor = request.access!;

				const result = await prisma.$transaction(async tx => {
					span.addEvent("database.query.existing_user");

					// Lock the user until the update is written, so the checks below still hold when it happens
					await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${id} FOR UPDATE`;
					const existingUser = await tx.user.findUnique({
						where: { id },
						include: { customRole: true }
					});

					if (!existingUser) return notFoundResponse("用戶不存在");

					// Prevent admins from locking themselves out by changing their own role or deactivating their own account
					const changesOwnRole = (updateData.role !== undefined && updateData.role !== existingUser.role) || (updateData.roleId !== undefined && updateData.roleId !== existingUser.roleId);
					if (request.user?.id === id && (changesOwnRole || updateData.isActive === false)) {
						return editDeniedResponse("無法變更自己的角色或停用自己的帳號");
					}

					// Only full admins may touch admin accounts or hand out the admin role
					if (actor.role !== "admin" && (existingUser.role === "admin" || updateData.role === "admin")) {
						return editDeniedResponse("只有管理員可以修改管理員帳號或指派管理員角色");
					}

					// Whatever the change is, the user's current access must be within the editor's own, even while the account is disabled
					const currentAccess = resolveAccess(existingUser);
					if (exceedsActorAccess(actor, [...currentAccess.permissions], currentAccess.allEvents, currentAccess.eventIds)) {
						return editDeniedResponse("這位使用者的權限超出你的權限範圍，無法修改");
					}

					// Only full admins may change the address a user signs in with. Sending back the current one is not a change,
					// whatever its letter case: sign-in ignores case as well.
					if (actor.role !== "admin" && updateData.email !== undefined && updateData.email.toLowerCase() !== existingUser.email.toLowerCase()) {
						return editDeniedResponse("只有管理員可以修改電子郵件");
					}

					if (updateData.email && updateData.email !== existingUser.email) {
						span.addEvent("database.check.email_conflict");

						const emailConflict = await tx.user.findFirst({
							where: {
								email: updateData.email,
								id: { not: id }
							}
						});

						if (emailConflict) return conflictResponse("電子郵件已被使用");
					}

					const validRoles = ["admin", "viewer", "eventAdmin", "custom"];
					if (updateData.role && !validRoles.includes(updateData.role)) {
						span.setAttribute("validation.error", `Invalid role: ${updateData.role}`);
						span.setAttribute("validation.field", "role");
						span.setAttribute("validation.validRoles", validRoles.join(","));
						return validationErrorResponse("無效的用戶角色");
					}

					if (updateData.role) {
						span.setAttribute("user.role.new", updateData.role);
					}

					// Work out the custom role the user ends up with (undefined = unchanged)
					const nextRole = updateData.role ?? existingUser.role;
					let nextRoleId: string | null | undefined;
					if (updateData.role !== undefined || updateData.roleId !== undefined) {
						nextRoleId = nextRole === "custom" ? (updateData.roleId ?? existingUser.roleId) : null;
					}

					let nextCustomRole = existingUser.customRole;
					if (nextRole === "custom" && nextRoleId !== undefined) {
						nextCustomRole = nextRoleId ? await tx.role.findUnique({ where: { id: nextRoleId } }) : null;
						if (!nextCustomRole) return validationErrorResponse("請選擇有效的自訂角色");
					}

					const { permissions, email, roleId: _roleId, ...restUpdateData } = updateData;
					const nextPermissions = permissions ? JSON.stringify(permissions) : existingUser.permissions;

					// Nobody may hand out more access than they have themselves. What counts is the access the user ends up with.
					const nextAccess = resolveAccess({ role: nextRole, permissions: nextPermissions, customRole: nextCustomRole });
					if (exceedsActorAccess(actor, [...nextAccess.permissions], nextAccess.allEvents)) {
						return editDeniedResponse("無法指派超出自己權限範圍的角色");
					}
					if (exceedsActorAccess(actor, [], false, permissions ?? nextAccess.eventIds)) {
						return editDeniedResponse("無法指派自己無權管理的活動");
					}

					const updatePayload: Prisma.UserUncheckedUpdateInput = {
						...restUpdateData,
						...(email !== undefined && actor.role === "admin" && { email }),
						...(permissions && { permissions: nextPermissions }),
						...(nextRoleId !== undefined && { roleId: nextRoleId }),
						updatedAt: new Date()
					};

					span.addEvent("database.update.user");

					const user = await tx.user.update({
						where: { id },
						data: updatePayload,
						select: {
							id: true,
							name: true,
							email: true,
							emailVerified: true,
							image: true,
							role: true,
							permissions: true,
							roleId: true,
							customRole: { select: { id: true, name: true } },
							isActive: true,
							phoneNumber: true,
							phoneVerified: true,
							createdAt: true,
							updatedAt: true
						}
					});
					return { user };
				});

				if ("response" in result) {
					span.setStatus({ code: SpanStatusCode.OK });
					return reply.code(result.statusCode).send(result.response);
				}

				const { user } = result;
				const userWithParsedPermissions = {
					...user,
					role: UserRoleSchema.parse(user.role),
					permissions: parseStringList(user.permissions, "user permissions"),
					phoneVerified: user.phoneVerified ?? false,
					createdAt: user.createdAt,
					updatedAt: user.updatedAt
				};

				span.setStatus({ code: SpanStatusCode.OK });
				return reply.send(successResponse(userWithParsedPermissions, "用戶更新成功"));
			} catch (error) {
				span.recordException(error as Error);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: "Failed to update user"
				});
				componentLogger.error({ error }, "Update user error");
				const { response, statusCode } = serverErrorResponse("更新用戶失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);
};

export default adminUsersRoutes;
