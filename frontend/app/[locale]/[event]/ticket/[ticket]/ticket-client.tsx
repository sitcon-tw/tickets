"use client";

import PageSpinner from "@/components/PageSpinner";
import { Button } from "@/components/ui/button";
import { useAlert } from "@/contexts/AlertContext";
import { getTranslations } from "@/i18n/helpers";
import { Link, useRouter } from "@/i18n/navigation";
import { authAPI, eventsAPI, invitationCodesAPI, ticketsAPI } from "@/lib/api/endpoints";
import { saveReferralSource } from "@/lib/api/referral-source";
import { getLoginHref } from "@/lib/utils/login-url";
import { claimStoredReferral, rememberReferralLink } from "@/lib/utils/referral-link";
import { isTicketExpired, isTicketNotYetAvailable, isTicketSoldOut } from "@/lib/utils/sale-phase";
import { serverNow } from "@/lib/utils/server-clock";
import { writeStoredTicketSelection } from "@/lib/utils/ticketSelection";
import { PublicTicketDetailSchema, type PublicEventDetail } from "@sitcontix/types";
import { useLocale } from "next-intl";
import Image from "next/image";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useReducer, useState } from "react";
import { z } from "zod/v4";

type FailureKind = "event" | "ticket" | "load";

type TicketPageState = {
	isLoading: boolean;
	hasError: boolean;
	failureKind: FailureKind | null;
	errorMessage: string;
	isNotYetAvailable: boolean;
	isReady: boolean;
};

type TicketPageAction = { type: "ready" } | { type: "failed"; kind?: FailureKind; message?: string; isNotYetAvailable?: boolean } | { type: "reset" };

const initialTicketPageState: TicketPageState = {
	isLoading: true,
	hasError: false,
	failureKind: null,
	errorMessage: "",
	isNotYetAvailable: false,
	isReady: false
};

function ticketPageReducer(state: TicketPageState, action: TicketPageAction): TicketPageState {
	switch (action.type) {
		case "ready":
			return { ...state, isLoading: false, isReady: true };
		case "failed":
			return {
				isLoading: false,
				hasError: true,
				failureKind: action.kind ?? null,
				errorMessage: action.message || "",
				isNotYetAvailable: action.isNotYetAvailable || false,
				isReady: false
			};
		case "reset":
			return initialTicketPageState;
	}
}

/** Fallback link, shown only if the automatic redirect has not happened after a few seconds. */
function ManualContinue({ href, label }: { href: string; label: string }) {
	const [visible, setVisible] = useState(false);

	useEffect(() => {
		const timer = window.setTimeout(() => setVisible(true), 4000);
		return () => window.clearTimeout(timer);
	}, []);

	return (
		<Link
			href={href}
			className={`text-sm text-muted-foreground underline underline-offset-4 transition-opacity duration-500 hover:text-foreground ${visible ? "opacity-100" : "pointer-events-none opacity-0"}`}
			tabIndex={visible ? 0 : -1}
		>
			{label}
		</Link>
	);
}

export default function SetTicket() {
	const { showAlert } = useAlert();
	const locale = useLocale();
	const params = useParams();
	const router = useRouter();

	const [state, dispatch] = useReducer(ticketPageReducer, initialTicketPageState);
	const { isLoading, errorMessage, failureKind, isNotYetAvailable, isReady } = state;

	const t = getTranslations(locale, {
		ticketSaleEnded: {
			"zh-Hant": "票券銷售已結束。",
			en: "Ticket sale has ended."
		},
		ticketNotYetAvailable: {
			"zh-Hant": "此票種尚未開放報名。您可以先登入，並在開放時間後再試。",
			en: "This ticket is not yet available for registration. You can log in first and try again after the sale starts."
		},
		ticketSoldOut: {
			"zh-Hant": "票券已售完。",
			en: "Ticket is sold out."
		},
		error: {
			"zh-Hant": "發生錯誤，請稍後再試。",
			en: "An error occurred. Please try again later."
		},
		redirecting: {
			"zh-Hant": "正在前往報名表單",
			en: "Taking you to the registration form"
		},
		redirectingHint: {
			"zh-Hant": "票券已確認，馬上就好。",
			en: "Your ticket is confirmed. Just a moment."
		},
		redirectManual: {
			"zh-Hant": "沒有自動跳轉？點此繼續",
			en: "Not redirected? Continue here"
		},
		eventNotFound: {
			"zh-Hant": "找不到活動",
			en: "Event not found"
		},
		failedToLoadEvents: {
			"zh-Hant": "載入活動失敗 :(",
			en: "Failed to load events :("
		},
		tryToDebug: {
			"zh-Hant": "請確認網址正確，或嘗試於稍後重新整理。",
			en: "Please ensure the URL is correct, or try refreshing later."
		},
		loadFailed: {
			"zh-Hant": "載入失敗",
			en: "Load failed"
		},
		ticketNotFound: {
			"zh-Hant": "找不到票券",
			en: "Ticket not found"
		},
		pleaseLoginFirst: {
			"zh-Hant": "請先登入以查看報名時間",
			en: "Please log in first to view registration schedule"
		},
		goToLogin: {
			"zh-Hant": "前往登入",
			en: "Go to Login"
		},
		ticketUnavailable: {
			"zh-Hant": "票券暫時無法使用",
			en: "Ticket Currently Unavailable"
		},
		backToEvent: {
			"zh-Hant": "返回活動頁面",
			en: "Back to Event"
		},
		inviteCodeRequired: {
			"zh-Hant": "此票券需要邀請碼才能報名。",
			en: "This ticket requires an invitation code to register."
		},
		inviteCodeInvalid: {
			"zh-Hant": "邀請碼無效或已過期。",
			en: "The invitation code is invalid or has expired."
		}
	});

	const fetchEvent = useCallback(async (): Promise<{ ok: true; event: PublicEventDetail } | { ok: false; kind: FailureKind }> => {
		const eventSlug = params.event as string;
		try {
			const foundEvent = await eventsAPI.findBySlug(eventSlug);
			if (foundEvent) {
				return { ok: true, event: foundEvent };
			}
			showAlert(t.eventNotFound, "error");
			return { ok: false, kind: "event" };
		} catch {
			showAlert(t.loadFailed, "error");
		}
		return { ok: false, kind: "load" };
	}, [params.event, showAlert, t.eventNotFound, t.loadFailed]);

	const fetchTicket = useCallback(async () => {
		const ticketId = params.ticket as string;
		try {
			const ticketData = await ticketsAPI.getTicket(ticketId);

			if (ticketData?.success && ticketData.data) {
				return ticketData.data;
			}
			showAlert(t.ticketNotFound, "error");
		} catch {
			showAlert(t.loadFailed, "error");
		}
		return null;
	}, [params.ticket, showAlert, t.loadFailed, t.ticketNotFound]);

	const handleTicketSelect = useCallback(
		async (ticket: z.infer<typeof PublicTicketDetailSchema>, eventId: string): Promise<boolean> => {
			const now = serverNow();
			if (isTicketExpired(ticket, now)) {
				showAlert(t.ticketSaleEnded, "error");
				dispatch({ type: "failed", message: t.ticketSaleEnded });
				return false;
			}

			if (isTicketNotYetAvailable(ticket, now)) {
				showAlert(t.ticketNotYetAvailable, "warning");
				dispatch({ type: "failed", message: t.ticketNotYetAvailable, isNotYetAvailable: true });
				return false;
			}

			if (isTicketSoldOut(ticket)) {
				showAlert(t.ticketSoldOut, "error");
				dispatch({ type: "failed", message: t.ticketSoldOut });
				return false;
			}

			const invitationCode = new URLSearchParams(window.location.search).get("inv") || localStorage.getItem("invitationCode");

			// Check if ticket requires invite code
			if (ticket.requireInviteCode) {
				if (!invitationCode) {
					showAlert(t.inviteCodeRequired, "error");
					dispatch({ type: "failed", message: t.inviteCodeRequired });
					return false;
				}

				// Validate the invite code
				try {
					const verifyResult = await invitationCodesAPI.verify({ code: invitationCode, ticketId: ticket.id });
					if (!verifyResult?.success || !verifyResult.data?.valid) {
						showAlert(t.inviteCodeInvalid, "error");
						dispatch({ type: "failed", message: t.inviteCodeInvalid });
						return false;
					}
				} catch {
					showAlert(t.inviteCodeInvalid, "error");
					dispatch({ type: "failed", message: t.inviteCodeInvalid });
					return false;
				}
			}

			try {
				writeStoredTicketSelection({
					ticketId: ticket.id,
					eventId: eventId,
					invitationCode: invitationCode || undefined
				});
				return true;
			} catch (error) {
				console.warn("Unable to access localStorage", error);
				dispatch({ type: "failed", message: t.error });
				return false;
			}
		},
		[t.ticketSaleEnded, t.ticketNotYetAvailable, t.ticketSoldOut, t.inviteCodeRequired, t.inviteCodeInvalid, t.error, showAlert]
	);

	useEffect(() => {
		rememberReferralLink(params.event as string);
		// Stay in the loading state until the event, the ticket and any invite-code check are all settled,
		// so a half-finished load never flashes an error screen.
		// A failed session check is not treated as signed out; the form checks again.
		const session = authAPI.getSession().catch(() => "unknown" as const);
		void Promise.all([fetchEvent(), fetchTicket(), session]).then(async ([eventResult, ticketData, sessionData]) => {
			if (!eventResult.ok) {
				dispatch({ type: "failed", kind: eventResult.kind });
				return;
			}
			if (!ticketData) {
				dispatch({ type: "failed", kind: "ticket" });
				return;
			}
			const { event } = eventResult;
			if (sessionData && sessionData !== "unknown") {
				claimStoredReferral(params.event as string, sessionData.user.id);
				if (event.salePhase) void saveReferralSource(params.event as string, event.id);
			}
			const isValid = await handleTicketSelect(ticketData, event.id);
			if (!isValid) return;
			if (sessionData) {
				dispatch({ type: "ready" });
			} else {
				// Come back to this link instead of the form: on another device the form wouldn't know the ticket, the invitation code or the referral code
				router.replace(getLoginHref());
			}
		});
	}, [fetchEvent, fetchTicket, handleTicketSelect, params.event, router]);

	// The ticket is validated and stashed in localStorage, so send the visitor straight on to the form.
	// The link below stays as a fallback if the navigation does not happen.
	useEffect(() => {
		if (isReady) router.replace(`/${params.event as string}/form`);
	}, [isReady, router, params.event]);

	return (
		<>
			{isLoading ? (
				<main>
					<div className="flex items-center justify-center h-screen">
						<PageSpinner />
					</div>
				</main>
			) : isReady ? (
				<main className="h-screen flex flex-col items-center justify-center gap-5 p-8 text-center" aria-live="polite">
					<Image src="/assets/small-stone.png" alt="" width={56} height={56} className="animate-spin" />
					<div className="space-y-2">
						<h1 className="text-2xl font-bold text-foreground">{t.redirecting}</h1>
						<p className="text-muted-foreground">{t.redirectingHint}</p>
					</div>
					<div className="h-1 w-48 overflow-hidden rounded-full bg-muted" aria-hidden="true">
						<div className="h-full w-1/2 animate-pulse rounded-full bg-primary" />
					</div>
					<ManualContinue href={`/${params.event as string}/form`} label={t.redirectManual} />
				</main>
			) : (
				<main className="h-screen flex flex-col items-center justify-center gap-6 p-8">
					<h1 className="text-4xl font-bold mb-4 text-center text-foreground">
						{errorMessage ? t.ticketUnavailable : failureKind === "ticket" ? t.ticketNotFound : failureKind === "event" ? t.eventNotFound : t.loadFailed}
					</h1>
					<p className="text-center text-muted-foreground max-w-md">{errorMessage || t.tryToDebug}</p>

					<div className="flex gap-4 mt-4">
						{isNotYetAvailable && (
							<Button asChild variant="default">
								<Link href={getLoginHref()}>{t.goToLogin}</Link>
							</Button>
						)}
						<Button asChild variant="secondary">
							<Link href={`/${params.event as string}`}>{t.backToEvent}</Link>
						</Button>
					</div>
				</main>
			)}
		</>
	);
}
