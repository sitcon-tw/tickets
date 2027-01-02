"use client";

import Lanyard from "@/components/Lanyard";
import QRCodePopup from "@/components/QRCodePopup";
import ReferralCard from "@/components/referral/ReferralCard";
import Spinner from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { getTranslations } from "@/i18n/helpers";
import { Link, useRouter } from "@/i18n/navigation";
import { eventsAPI, registrationsAPI } from "@/lib/api/endpoints";
import { useMyReferral } from "@/lib/hooks/useMyReferral";
import { getLocalizedText } from "@/lib/utils/localization";
import { isSaleOver } from "@/lib/utils/sale-phase";
import { serverNow } from "@/lib/utils/server-clock";
import type { PublicEventDetail } from "@sitcontix/types";
import { ArrowLeft, CheckCheck } from "lucide-react";
import { useLocale } from "next-intl";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useReducer, useRef } from "react";
import { findEventRegistration } from "../registration-utils";

type PageStatus = "loading" | "loaded" | "pending" | "notRegistered" | "eventNotFound" | "error";

type SuccessRegistrationState = {
	pageStatus: PageStatus;
	event: PublicEventDetail | null;
	registrationId: string | null;
	registerationTicketName: string | null;
	checkInToken: string | null;
	isCancelled: boolean;
	checkedIn: boolean;
};

type SuccessRegistrationAction =
	| { type: "eventLoaded"; event: PublicEventDetail }
	| {
			type: "registrationLoaded";
			registrationId: string;
			checkInToken: string | null;
			registerationTicketName: string;
			isCancelled: boolean;
			checkedIn: boolean;
	  }
	| { type: "pendingRegistration" }
	| { type: "missingRegistration" }
	| { type: "eventNotFound" }
	| { type: "failed" };

function successRegistrationReducer(state: SuccessRegistrationState, action: SuccessRegistrationAction): SuccessRegistrationState {
	switch (action.type) {
		case "eventLoaded":
			return { ...state, event: action.event };
		case "registrationLoaded":
			return {
				...state,
				pageStatus: "loaded",
				registrationId: action.registrationId,
				checkInToken: action.checkInToken,
				registerationTicketName: action.registerationTicketName,
				isCancelled: action.isCancelled,
				checkedIn: action.checkedIn
			};
		case "pendingRegistration":
			return { ...state, pageStatus: "pending" };
		case "missingRegistration":
			return { ...state, pageStatus: "notRegistered" };
		case "eventNotFound":
			return { ...state, pageStatus: "eventNotFound" };
		case "failed":
			return { ...state, pageStatus: "error" };
		default:
			return state;
	}
}

type QrPopupState = {
	showQRCode: boolean;
	qrValue: string;
};

type QrPopupAction = { type: "opened"; qrValue: string } | { type: "closed" };

function qrPopupReducer(state: QrPopupState, action: QrPopupAction): QrPopupState {
	switch (action.type) {
		case "opened":
			return { showQRCode: true, qrValue: action.qrValue };
		case "closed":
			return { ...state, showQRCode: false };
		default:
			return state;
	}
}

type NavigationLoadingState = {
	viewRefLoading: boolean;
	viewRegLoading: boolean;
};

type NavigationLoadingAction = { type: "viewReferral" } | { type: "viewRegistration" };

function navigationLoadingReducer(state: NavigationLoadingState, action: NavigationLoadingAction): NavigationLoadingState {
	switch (action.type) {
		case "viewReferral":
			return { ...state, viewRefLoading: true };
		case "viewRegistration":
			return { ...state, viewRegLoading: true };
		default:
			return state;
	}
}

function StatusView({ title, description, backHref, backLabel }: { title: string; description?: string; backHref: string; backLabel: string }) {
	return (
		<main className="h-screen flex flex-col items-center justify-center gap-6 p-8">
			<h1 className="text-4xl font-bold text-center text-foreground">{title}</h1>
			{description && <p className="max-w-md text-center text-muted-foreground">{description}</p>}
			<Button asChild variant="secondary">
				<Link href={backHref}>
					<ArrowLeft size={24} />
					{backLabel}
				</Link>
			</Button>
		</main>
	);
}

function SuccessContent() {
	const locale = useLocale();
	const router = useRouter();
	const params = useParams();
	const searchParams = useSearchParams();
	const autoCheckin = searchParams.has("checkin");
	const eventSlug = params.event as string;

	const [{ pageStatus, event, registrationId, registerationTicketName, checkInToken, isCancelled, checkedIn }, dispatchRegistration] = useReducer(successRegistrationReducer, {
		pageStatus: "loading",
		event: null,
		registrationId: null,
		registerationTicketName: null,
		checkInToken: null,
		isCancelled: false,
		checkedIn: false
	});
	// Someone who cancelled can still have a code, if the event already gives codes to people without a ticket
	const { referral, retry } = useMyReferral(pageStatus === "loaded" ? event : null, isCancelled ? null : registrationId);
	const showReferral = !isCancelled || referral.status === "ready";
	const [{ viewRefLoading, viewRegLoading }, dispatchNavigationLoading] = useReducer(navigationLoadingReducer, {
		viewRefLoading: false,
		viewRegLoading: false
	});
	const [{ showQRCode, qrValue }, dispatchQrPopup] = useReducer(qrPopupReducer, { showQRCode: false, qrValue: "" });
	const lanyardAnchorRef = useRef<HTMLDivElement>(null);

	const t = getTranslations(locale, {
		success: {
			"zh-Hant": "報名成功！",
			en: "You're In!"
		},
		cancelled: {
			"zh-Hant": "報名已取消",
			en: "Registration Cancelled"
		},
		cancelledDesc: {
			"zh-Hant": "你的這筆報名已取消。如需參加，請回到活動頁面重新報名。",
			en: "This registration has been cancelled. To attend, go back to the event page and register again."
		},
		pendingTitle: {
			"zh-Hant": "報名尚未完成",
			en: "Registration Not Complete"
		},
		pendingDesc: {
			"zh-Hant": "你的座位目前僅暫時保留，報名尚未完成。請回到活動頁面選擇票種並送出報名表單。",
			en: "Your seat is only temporarily held and your registration isn't finished yet. Go back to the event page, select a ticket and submit the registration form."
		},
		notRegisteredTitle: {
			"zh-Hant": "你尚未報名此活動",
			en: "You haven't registered for this event"
		},
		eventNotFound: {
			"zh-Hant": "找不到此活動",
			en: "Event not found"
		},
		backToEvent: {
			"zh-Hant": "返回活動頁面",
			en: "Back to event"
		},
		backToHome: {
			"zh-Hant": "返回首頁",
			en: "Back to home"
		},
		emailCheck: {
			"zh-Hant": "請多留意電子信箱",
			en: "Please check your email inbox"
		},
		inviteFriends: {
			"zh-Hant": "歡迎使用以下推薦碼或推薦連結，邀請朋友一起參加：",
			en: "Use the following code or link to invite friends:"
		},
		qrDesc: {
			"zh-Hant": "如何報到？",
			en: "How to check in?"
		},
		loadFailed: {
			"zh-Hant": "載入失敗",
			en: "Load failed"
		},
		viewReferralStatus: {
			"zh-Hant": "查看推薦狀態",
			en: "View Referral Status"
		},
		viewMyRegistration: {
			"zh-Hant": "查看/編輯報名",
			en: "View/Edit Registration"
		},
		checkedIn: {
			"zh-Hant": "已報到",
			en: "Checked in"
		},
		viewQRCode: {
			"zh-Hant": "查看報到方式",
			en: "View Check-in Info"
		}
	});

	function openQRCode(token: string | null | undefined) {
		if (!token) return;
		dispatchQrPopup({ type: "opened", qrValue: token });
	}

	useEffect(() => {
		const loadSuccessInfo = async () => {
			let eventRegistration;
			try {
				const foundEvent = await eventsAPI.findBySlug(eventSlug);

				if (!foundEvent) {
					dispatchRegistration({ type: "eventNotFound" });
					return;
				}

				dispatchRegistration({ type: "eventLoaded", event: foundEvent });

				const registrations = await registrationsAPI.getAll();
				eventRegistration = findEventRegistration(registrations.data, foundEvent.id);
			} catch (error) {
				console.error("Failed to load registrations:", error);
				dispatchRegistration({ type: "failed" });
				return;
			}

			if (!eventRegistration) {
				dispatchRegistration({ type: "missingRegistration" });
				return;
			}
			// A pending row is only an unfinished seat hold, not a completed registration.
			if (eventRegistration.status === "pending") {
				dispatchRegistration({ type: "pendingRegistration" });
				return;
			}

			let ticketname = getLocalizedText(eventRegistration.ticket?.name, locale) || "Ticket";
			ticketname = ticketname
				.replace(/\(.*?\)/g, "")
				.replace(/（.*?）/g, "")
				.trim();
			const isRegistrationCancelled = eventRegistration.status === "cancelled";
			dispatchRegistration({
				type: "registrationLoaded",
				registrationId: eventRegistration.id,
				checkInToken: eventRegistration.checkInToken ?? null,
				registerationTicketName: ticketname,
				isCancelled: isRegistrationCancelled,
				checkedIn: isRegistrationCancelled ? false : (eventRegistration.checkedIn ?? false)
			});
			if (isRegistrationCancelled) return;

			if (autoCheckin) {
				openQRCode(eventRegistration.checkInToken);
			}
		};
		void loadSuccessInfo();
	}, [autoCheckin, eventSlug, locale]);

	const eventPath = `/${eventSlug}`;

	if (pageStatus === "loading") {
		return (
			<div className="flex items-center justify-center h-screen">
				<Spinner />
			</div>
		);
	}
	if (pageStatus === "eventNotFound") {
		return <StatusView title={t.eventNotFound} backHref="/" backLabel={t.backToHome} />;
	}
	if (pageStatus === "error") {
		return <StatusView title={t.loadFailed} backHref={eventPath} backLabel={t.backToEvent} />;
	}
	if (pageStatus === "notRegistered") {
		return <StatusView title={t.notRegisteredTitle} backHref={eventPath} backLabel={t.backToEvent} />;
	}
	if (pageStatus === "pending") {
		return <StatusView title={t.pendingTitle} description={t.pendingDesc} backHref={eventPath} backLabel={t.backToEvent} />;
	}

	return (
		<>
			<div className="grid grid-cols-1 sm:grid-cols-[60%_40%] md:grid-cols-[50%_50%] max-w-full overflow-hidden">
				<section className="pt-20 px-4 flex flex-col justify-center sm:items-end items-center min-w-0">
					<div className="flex w-full max-w-md flex-col gap-4">
						<h1 className="my-4 text-4xl font-bold min-[360px]:text-5xl">{isCancelled ? t.cancelled : t.success}</h1>
						{isCancelled && <p className="text-muted-foreground">{t.cancelledDesc}</p>}
						{!isCancelled && checkedIn && (
							<span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-green-500/10 px-3 py-1 text-sm font-medium text-green-700 ring-1 ring-inset ring-green-600/20 dark:text-green-400 dark:ring-green-400/20">
								<CheckCheck size={16} />
								{t.checkedIn}
							</span>
						)}
						{!isCancelled && <p>{t.emailCheck}</p>}
						{showReferral && (
							<>
								{!isCancelled && <p>{t.inviteFriends}</p>}
								<ReferralCard eventSlug={eventSlug} referral={referral} onRetry={retry} saleOver={!!event && isSaleOver(event, serverNow())} />
							</>
						)}
						{!isCancelled && (
							<>
								<h3 className="text-xl font-semibold mt-2">{t.qrDesc}</h3>
								{checkInToken && (
									<Button onClick={() => openQRCode(checkInToken)} className="flex items-center gap-2 mb-2">
										<CheckCheck size={24} /> {t.viewQRCode}
									</Button>
								)}
							</>
						)}
						<div className="border-t-2 border-gray-700" />
						<div className="mt-2 flex flex-wrap gap-4">
							{registrationId && (
								<Button
									className="flex-1 px-3"
									isLoading={viewRegLoading}
									onClick={() => {
										dispatchNavigationLoading({ type: "viewRegistration" });
										router.push(`/my-registration/${registrationId}`);
									}}
								>
									{t.viewMyRegistration}
								</Button>
							)}
							{showReferral && (
								<Button
									className="flex-1 px-3"
									isLoading={viewRefLoading}
									onClick={() => {
										dispatchNavigationLoading({ type: "viewReferral" });
										router.push(`${eventPath}/referral-status`);
									}}
								>
									{t.viewReferralStatus}
								</Button>
							)}
						</div>
						<Button variant="outline" className="w-fit" onClick={() => router.push(eventPath)}>
							<ArrowLeft size={18} /> {t.backToEvent}
						</Button>
					</div>
				</section>
				<div ref={lanyardAnchorRef} className="hidden sm:block h-screen">
					<Lanyard position={[0, 0, 20]} gravity={[0, -40, 0]} name={registerationTicketName || undefined} anchorRef={lanyardAnchorRef} />
				</div>
			</div>
			{checkInToken && (
				<QRCodePopup isOpen={showQRCode} onClose={() => dispatchQrPopup({ type: "closed" })} qrValue={qrValue} useOpass={event?.useOpass ?? true} opassEventId={event?.opassEventId ?? null} />
			)}
		</>
	);
}

export default function Success() {
	return (
		<Suspense
			fallback={
				<div className="flex items-center justify-center h-screen">
					<Spinner />
				</div>
			}
		>
			<SuccessContent />
		</Suspense>
	);
}
