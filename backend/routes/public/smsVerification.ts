import prisma from "#config/database";
import { auth } from "#lib/auth";
import { getClientIP } from "#lib/client-ip";
import { generateVerificationCode, sendVerificationCode } from "#lib/sms";
import { confirmCurrentCode, lockAccountAndPhone } from "#lib/sms-confirmation";
import { codesMatch, recordAttempt, remainingDailyAttempts, type AttemptResult } from "#lib/sms-attempts";
import { tracer } from "#lib/tracing";
import { validateTurnstile } from "#lib/turnstile";
import { requireAuth } from "#middleware/auth";
import { isPrismaErrorCode } from "#utils/prisma-errors";
import { smsVerificationSchemas } from "#schemas";
import { serverErrorResponse, successResponse, unauthorizedResponse, validationErrorResponse } from "#utils/response";
import { sanitizeText } from "#utils/sanitize";
import { SpanStatusCode } from "@opentelemetry/api";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { fromNodeHeaders } from "better-auth/node";

const ALREADY_VERIFIED_MESSAGE = "您的手機號碼已經驗證過了";
const DAILY_LIMIT_MESSAGE = "驗證碼輸入次數已達上限，請稍後再試（最長 24 小時）";
const CODE_USED_UP_MESSAGE = "驗證碼已失效，請重新發送";

/** What to tell the user when there is no code left to try */
const attemptRefusedMessages: Record<Exclude<AttemptResult["status"], "recorded">, string> = {
	no_code: CODE_USED_UP_MESSAGE,
	code_used_up: CODE_USED_UP_MESSAGE,
	code_expired: "驗證碼已過期，請重新發送",
	daily_limit: DAILY_LIMIT_MESSAGE
};

function mismatchMessage(remaining: number, remainingToday: number): string {
	if (remainingToday === 0) return DAILY_LIMIT_MESSAGE;
	if (remaining === 0) return "驗證碼錯誤次數過多，此驗證碼已失效，請重新發送";
	return `驗證碼錯誤，還可以再試 ${Math.min(remaining, remainingToday)} 次`;
}

const smsVerificationRoutes: FastifyPluginAsync = async fastify => {
	fastify.addHook("preHandler", requireAuth);

	/**
	 * Send SMS verification code
	 * POST /api/sms-verification/send
	 */
	fastify.withTypeProvider<ZodTypeProvider>().post(
		"/sms-verification/send",
		{
			schema: smsVerificationSchemas.send
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.sms_verification.send");

			try {
				const session = await auth.api.getSession({
					headers: fromNodeHeaders(request.headers)
				});

				if (!session?.user) {
					span.addEvent("sms_verification.unauthorized");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Unauthorized" });
					const { response, statusCode } = unauthorizedResponse("請先登入");
					return reply.code(statusCode).send(response);
				}

				span.setAttribute("auth.user.id", session.user.id);

				const { phoneNumber, locale = "zh-Hant", turnstileToken } = request.body;
				const sanitizedPhoneNumber = sanitizeText(phoneNumber);
				const userId = session.user.id;

				const maskedPhone = sanitizedPhoneNumber.length > 4 ? `****${sanitizedPhoneNumber.slice(-4)}` : "****";
				span.setAttribute("sms.phone.masked", maskedPhone);
				span.setAttribute("sms.locale", locale);

				// Validate Turnstile token
				span.addEvent("sms_verification.turnstile_validation_start");
				const clientIP = getClientIP(request);
				const turnstileResult = await validateTurnstile(turnstileToken, {
					remoteip: clientIP,
					expectedAction: "sms-verification"
				});

				if (!turnstileResult.valid) {
					request.log.warn(
						{
							reason: turnstileResult.reason,
							errors: turnstileResult.errors,
							ip: clientIP
						},
						"Turnstile validation failed"
					);
					span.addEvent("sms_verification.turnstile_failed", {
						reason: turnstileResult.reason || "unknown"
					});
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Turnstile validation failed" });
					const { response, statusCode } = validationErrorResponse("驗證失敗，請重新整理頁面再試");
					return reply.code(statusCode).send(response);
				}

				span.addEvent("sms_verification.turnstile_validated");

				if (!sanitizedPhoneNumber.match(/^09\d{8}$/)) {
					span.addEvent("sms_verification.invalid_phone_format");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Invalid phone format" });
					const { response, statusCode } = validationErrorResponse("無效的手機號碼格式，請使用 09xxxxxxxx");
					return reply.code(statusCode).send(response);
				}

				const user = await prisma.user.findUnique({
					where: { id: userId },
					select: { phoneVerified: true }
				});

				if (user?.phoneVerified) {
					span.addEvent("sms_verification.already_verified");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Phone already verified" });
					const { response, statusCode } = validationErrorResponse("您的手機號碼已經驗證過了");
					return reply.code(statusCode).send(response);
				}

				const code = generateVerificationCode();
				const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
				span.setAttribute("sms.code.length", code.length);

				span.addEvent("sms_verification.rate_limit_check_start");
				const rateLimitResult = await prisma.$transaction(
					async tx => {
						const recentCodePhone = await tx.smsVerification.findFirst({
							where: {
								phoneNumber: sanitizedPhoneNumber,
								createdAt: {
									gt: new Date(Date.now() - 60000)
								}
							},
							orderBy: {
								createdAt: "desc"
							}
						});

						if (recentCodePhone) {
							return { error: "請稍後再試，驗證碼發送間隔需 60 秒" };
						}

						const recentCodeSender = await tx.smsVerification.findFirst({
							where: {
								userId,
								createdAt: {
									gt: new Date(Date.now() - 60000)
								}
							},
							orderBy: {
								createdAt: "desc"
							}
						});

						if (recentCodeSender) {
							return { error: "請稍後再試，驗證碼發送間隔需 60 秒" };
						}

						const todayStart = new Date();
						todayStart.setHours(0, 0, 0, 0);

						const todayEnd = new Date();
						todayEnd.setHours(23, 59, 59, 999);

						const todaySmsCountPhone = await tx.smsVerification.count({
							where: {
								phoneNumber: sanitizedPhoneNumber,
								createdAt: {
									gte: todayStart,
									lte: todayEnd
								}
							}
						});

						if (todaySmsCountPhone >= 3) {
							return { error: "此手機號碼今日已達到發送簡訊驗證碼的次數上限（3 次），請明天再試" };
						}

						const todaySmsCountUser = await tx.smsVerification.count({
							where: {
								userId,
								createdAt: {
									gte: todayStart,
									lte: todayEnd
								}
							}
						});

						if (todaySmsCountUser >= 3) {
							return { error: "您今日已達到發送簡訊驗證碼的次數上限（3 次），請明天再試" };
						}

						// A new code could not be tried either, so don't send one
						if ((await remainingDailyAttempts(tx, userId, sanitizedPhoneNumber)) === 0) {
							return { error: DAILY_LIMIT_MESSAGE };
						}

						// Stored as not-yet-sent: it only becomes this account's latest valid code once the
						// SMS provider has accepted it, so a failed delivery cannot invalidate an earlier code
						// the user still holds. It already counts toward the daily send limit and 60s interval.
						const created = await tx.smsVerification.create({
							data: {
								userId,
								phoneNumber: sanitizedPhoneNumber,
								code,
								expiresAt,
								sent: false
							},
							select: { id: true }
						});

						return { success: true, verificationId: created.id };
					},
					{ isolationLevel: "Serializable" }
				);

				if ("error" in rateLimitResult) {
					span.addEvent("sms_verification.rate_limited", {
						error: rateLimitResult.error
					});
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Rate limited" });
					const { response, statusCode } = validationErrorResponse(rateLimitResult.error);
					return reply.code(statusCode).send(response);
				}

				span.addEvent("sms_verification.rate_limit_passed");

				// Track SMS send attempt number for the user
				const todayStart = new Date();
				todayStart.setHours(0, 0, 0, 0);
				const todayEnd = new Date();
				todayEnd.setHours(23, 59, 59, 999);
				const attemptCount = await prisma.smsVerification.count({
					where: {
						userId: session.user.id,
						createdAt: {
							gte: todayStart,
							lte: todayEnd
						}
					}
				});
				span.setAttribute("sms_verification.attempt_number", attemptCount + 1);

				try {
					span.addEvent("sms_verification.send_start");
					await sendVerificationCode(sanitizedPhoneNumber, code, locale);
					span.addEvent("sms_verification.send_complete");
				} catch (smsError) {
					request.log.error({ error: smsError }, "SMS send error");
					span.recordException(smsError as Error);
					span.addEvent("sms_verification.send_failed");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "SMS send failed" });
					// Leave sent = false: the undelivered code must not become the latest valid one.
					const { response, statusCode } = serverErrorResponse("發送簡訊失敗，請稍後再試");
					return reply.code(statusCode).send(response);
				}

				// Publish delivery in the same order as attempts and confirmations.
				await prisma.$transaction(
					async tx => {
						await lockAccountAndPhone(tx, userId, sanitizedPhoneNumber);
						await tx.smsVerification.update({
							where: { id: rateLimitResult.verificationId },
							data: { sent: true }
						});
					},
					{ isolationLevel: "ReadCommitted" }
				);

				span.setStatus({ code: SpanStatusCode.OK });
				return reply.send(
					successResponse(
						{
							expiresAt
						},
						"驗證碼已發送"
					)
				);
			} catch (error) {
				// P2034: serialization conflict; P2028: transaction timed out or could not get a connection while queuing.
				if (isPrismaErrorCode(error, "P2034") || isPrismaErrorCode(error, "P2028")) {
					request.log.warn({ error }, "SMS verification transaction conflict detected");
					span.addEvent("sms_verification.transaction_conflict");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Transaction conflict" });
					const { response, statusCode } = validationErrorResponse("系統繁忙，請稍後再試");
					return reply.code(statusCode).send(response);
				}

				request.log.error({ error }, "Send SMS verification error");
				span.recordException(error as Error);
				span.setStatus({ code: SpanStatusCode.ERROR, message: "Failed to send SMS verification" });
				const { response, statusCode } = serverErrorResponse("發送驗證碼失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	/**
	 * Verify SMS code
	 * POST /api/sms-verification/verify
	 */
	fastify.withTypeProvider<ZodTypeProvider>().post(
		"/sms-verification/verify",
		{
			schema: smsVerificationSchemas.verify
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.sms_verification.verify");

			try {
				const session = await auth.api.getSession({
					headers: fromNodeHeaders(request.headers)
				});

				if (!session?.user) {
					span.addEvent("sms_verification.unauthorized");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Unauthorized" });
					const { response, statusCode } = unauthorizedResponse("請先登入");
					return reply.code(statusCode).send(response);
				}

				span.setAttribute("auth.user.id", session.user.id);

				const { phoneNumber, code } = request.body;
				const sanitizedPhoneNumber = sanitizeText(phoneNumber);
				const sanitizedCode = sanitizeText(code);
				const userId = session.user.id;

				const maskedPhone = sanitizedPhoneNumber.length > 4 ? `****${sanitizedPhoneNumber.slice(-4)}` : "****";
				span.setAttribute("sms.phone.masked", maskedPhone);
				span.setAttribute("sms.code.length", sanitizedCode.length);

				const currentUser = await prisma.user.findUnique({
					where: { id: userId },
					select: { phoneVerified: true }
				});

				if (currentUser?.phoneVerified) {
					span.addEvent("sms_verification.already_verified");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Phone already verified" });
					const { response, statusCode } = validationErrorResponse(ALREADY_VERIFIED_MESSAGE);
					return reply.code(statusCode).send(response);
				}

				// Record the try first and compare afterwards, so that every comparison has been counted
				span.addEvent("sms_verification.record_attempt");
				const attempt = await recordAttempt(userId, sanitizedPhoneNumber);

				if (attempt.status !== "recorded") {
					span.addEvent("sms_verification.attempt_refused", { reason: attempt.status });
					span.setStatus({ code: SpanStatusCode.ERROR, message: "No code to try" });
					const { response, statusCode } = validationErrorResponse(attemptRefusedMessages[attempt.status]);
					return reply.code(statusCode).send(response);
				}

				if (!codesMatch(attempt.code, sanitizedCode)) {
					span.addEvent("sms_verification.code_mismatch", { remaining: attempt.remaining, remaining_today: attempt.remainingToday });
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Code mismatch" });
					const { response, statusCode } = validationErrorResponse(mismatchMessage(attempt.remaining, attempt.remainingToday));
					return reply.code(statusCode).send(response);
				}

				const result = await prisma.$transaction(
					async tx => {
						span.addEvent("sms_verification.update_verification");
						const outcome = await confirmCurrentCode(tx, userId, sanitizedPhoneNumber, attempt.verificationId);
						if (outcome !== "confirmed") {
							span.setStatus({ code: SpanStatusCode.ERROR, message: outcome });
							if (outcome === "expired") return { error: attemptRefusedMessages.code_expired };
							if (outcome === "superseded") return { error: "驗證碼已失效，請輸入最新的驗證碼" };
							return { error: ALREADY_VERIFIED_MESSAGE };
						}

						// Transfer ownership only after proving possession of the number.
						await tx.user.updateMany({
							where: { phoneNumber: sanitizedPhoneNumber, id: { not: userId } },
							data: { phoneNumber: null, phoneVerified: false }
						});

						span.addEvent("sms_verification.update_user");
						await tx.user.update({
							where: { id: userId },
							data: {
								phoneNumber: sanitizedPhoneNumber,
								phoneVerified: true
							}
						});

						return { verified: true };
					},
					// The locks already keep a number with one account. Serializable would also make unrelated users conflict,
					// and the try of whoever has to start over is already spent.
					{ isolationLevel: "ReadCommitted" }
				);

				if ("error" in result) {
					const { response, statusCode } = validationErrorResponse(result.error);
					return reply.code(statusCode).send(response);
				}

				span.setStatus({ code: SpanStatusCode.OK });
				return reply.send(
					successResponse(
						{
							verified: true
						},
						"驗證成功"
					)
				);
			} catch (error) {
				// P2034: serialization conflict; P2028: transaction timed out or could not get a connection while queuing.
				if (isPrismaErrorCode(error, "P2034") || isPrismaErrorCode(error, "P2028")) {
					request.log.warn({ error }, "SMS verification transaction conflict detected");
					span.addEvent("sms_verification.transaction_conflict");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Transaction conflict" });
					const { response, statusCode } = validationErrorResponse("系統繁忙，請稍後再試");
					return reply.code(statusCode).send(response);
				}

				request.log.error({ error }, "Verify SMS code error");
				span.recordException(error as Error);
				span.setStatus({ code: SpanStatusCode.ERROR, message: "Failed to verify SMS code" });
				const { response, statusCode } = serverErrorResponse("驗證失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);

	/**
	 * Get user's phone verification status
	 * GET /api/sms-verification/status
	 */
	fastify.withTypeProvider<ZodTypeProvider>().get(
		"/sms-verification/status",
		{
			schema: smsVerificationSchemas.status
		},
		async (request, reply) => {
			const span = tracer.startSpan("route.sms_verification.get_status");

			try {
				const session = await auth.api.getSession({
					headers: fromNodeHeaders(request.headers)
				});

				if (!session?.user) {
					span.addEvent("sms_verification.unauthorized");
					span.setStatus({ code: SpanStatusCode.ERROR, message: "Unauthorized" });
					const { response, statusCode } = unauthorizedResponse("請先登入");
					return reply.code(statusCode).send(response);
				}

				span.setAttribute("auth.user.id", session.user.id);
				const userId = session.user.id;

				const user = await prisma.user.findUnique({
					where: { id: userId },
					select: {
						phoneNumber: true,
						phoneVerified: true
					}
				});

				span.setAttribute("sms.phone_verified", user?.phoneVerified || false);
				span.setStatus({ code: SpanStatusCode.OK });

				return reply.send(
					successResponse({
						phoneNumber: user?.phoneNumber,
						phoneVerified: user?.phoneVerified || false
					})
				);
			} catch (error) {
				request.log.error({ error }, "Get SMS verification status error");
				span.recordException(error as Error);
				span.setStatus({ code: SpanStatusCode.ERROR, message: "Failed to get SMS verification status" });
				const { response, statusCode } = serverErrorResponse("取得驗證狀態失敗");
				return reply.code(statusCode).send(response);
			} finally {
				span.end();
			}
		}
	);
};

export default smsVerificationRoutes;
