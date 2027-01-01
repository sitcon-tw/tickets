"use client";

import ReferralCard from "@/components/referral/ReferralCard";
import { Button } from "@/components/ui/button";
import { getTranslations } from "@/i18n/helpers";
import { useRouter } from "@/i18n/navigation";
import { authAPI, registrationsAPI, smsVerificationAPI } from "@/lib/api/endpoints";
import { getReferrer, type Referrer } from "@/lib/api/referral-source";
import { useMyReferral } from "@/lib/hooks/useMyReferral";
import { useServerTime } from "@/lib/hooks/useServerTime";
import { WelcomeProps } from "@/lib/types/components";
import { getLoginHref } from "@/lib/utils/login-url";
import { claimStoredReferral } from "@/lib/utils/referral-link";
import { currentSalePhase, getEventStage, hasAvailableTicket, isSaleOver, isTicketExpired, nextSaleStart } from "@/lib/utils/sale-phase";
import { readStoredTicketSelection, writeStoredTicketSelection } from "@/lib/utils/ticketSelection";
import { formatTaiwanDateTime } from "@/lib/utils/timezone";
import { ChevronDown } from "lucide-react";
import { useLocale } from "next-intl";
import { useEffect, useState } from "react";

const welcomeTranslations = {
	loginToRegister: {
		"zh-Hant": "登入後即可報名！",
		en: "Login to register!"
	},
	login: {
		"zh-Hant": "立刻登入",
		en: "Login now"
	},
	loggedInWelcome: {
		"zh-Hant": "歡迎回來！趕緊開始報名吧！",
		en: "Welcome back! Let's get you registered!"
	},
	loggedInWelcomeDescription: {
		"zh-Hant": "選擇下方的票種開始報名。",
		en: "Choose a ticket type below to get started."
	},
	haveNotVerifySMS1: {
		"zh-Hant": "您還沒有完成簡訊驗證！",
		en: "You haven't completed SMS verification!"
	},
	haveNotVerifySMS2: {
		"zh-Hant": "某些票券可能需要驗證手機號碼才能報名。前往驗證：",
		en: "Some tickets may require a verified phone number to register. Verify now:"
	},
	verifyNow: {
		"zh-Hant": "驗證手機",
		en: "Verify now"
	},
	registeredWelcome: {
		"zh-Hant": "你已完成報名！",
		en: "Registration Complete!"
	},
	viewRegDetail: {
		"zh-Hant": "查看報名資料",
		en: "View Registration Details"
	},
	referralWelcome: {
		"zh-Hant": "邀請你一起參加 SITCON！",
		en: "invites you to join SITCON!"
	},
	referralAutofill: {
		"zh-Hant": "索票時會自動帶入推薦碼",
		en: "This referral code will be filled in when you claim a ticket:"
	},
	friend: {
		"zh-Hant": "朋友",
		en: "Friend"
	},
	loading: {
		"zh-Hant": "載入中...",
		en: "Loading..."
	},
	welcomeBack: {
		"zh-Hant": "歡迎回來！",
		en: "Welcome back!"
	},
	saleOpensAt: {
		"zh-Hant": "開放索票時間：",
		en: "Tickets available from: "
	},
	notOnSaleYet: {
		"zh-Hant": "目前還沒有開放索票。",
		en: "Tickets aren't available yet."
	},
	invitedTicket: {
		"zh-Hant": "如果你有邀請碼，現在就可以在下方選擇需要邀請碼的票種。",
		en: "If you have an invitation code, you can already choose a ticket that requires one below."
	},
	preRegistrationSoon: {
		"zh-Hant": "提前註冊即將開始",
		en: "Pre-registration opens soon"
	},
	preRegistrationOpensAt: {
		"zh-Hant": "提前註冊開始時間：",
		en: "Pre-registration opens: "
	},
	preRegistrationSoonAnonymous: {
		"zh-Hant": "開始後登入，就能拿到自己的推薦碼，邀請朋友一起參加。",
		en: "Once it opens, log in to get your own referral code and invite your friends."
	},
	preRegistrationSoonMember: {
		"zh-Hant": "開始後，這裡會顯示你的推薦碼，讓你邀請朋友一起參加。",
		en: "Once it opens, your referral code will show up here so you can invite your friends."
	},
	preRegistrationOpen: {
		"zh-Hant": "提前註冊開始了！",
		en: "Pre-registration is open!"
	},
	preRegistrationAnonymous: {
		"zh-Hant": "登入或註冊後，就能拿到自己的推薦碼，邀請朋友一起參加。",
		en: "Log in or sign up to get your own referral code and invite your friends."
	},
	notATicket: {
		"zh-Hant": "註冊不等於取得門票，開放索票後仍須完成索票。",
		en: "Signing up does not get you a ticket. You still have to claim one once tickets are available."
	},
	loginOrSignUp: {
		"zh-Hant": "登入／註冊",
		en: "Log in / Sign up"
	},
	preRegistrationMember: {
		"zh-Hant": "還沒開放索票，可以先把推薦碼分享給朋友。",
		en: "Tickets aren't available yet, but you can already share your referral code with friends."
	},
	noTicketYet: {
		"zh-Hant": "你還沒有取得門票",
		en: "You don't have a ticket yet"
	},
	claimDescription: {
		"zh-Hant": "已經開放索票了！選擇票種並送出報名表單，才算完成索票。",
		en: "Tickets are available now! Choose a ticket and submit the registration form to claim it."
	},
	claimTicket: {
		"zh-Hant": "前往索票",
		en: "Claim a ticket"
	},
	allSoldOut: {
		"zh-Hant": "目前開放的票種都已售完。",
		en: "All tickets that are currently available have been claimed."
	},
	seatHeld: {
		"zh-Hant": "你的座位還在保留中",
		en: "Your seat is still being held"
	},
	seatHeldUntil: {
		"zh-Hant": "還沒完成索票。請在 {time}前送出報名表單，逾時座位就會釋出。",
		en: "You haven't claimed your ticket yet. Submit the registration form before {time}, or your seat will be released."
	},
	continueRegistration: {
		"zh-Hant": "繼續報名",
		en: "Continue registration"
	},
	viewMyReferralCode: {
		"zh-Hant": "查看我的推薦碼",
		en: "View my referral code"
	},
	saleOver: {
		"zh-Hant": "索票已結束",
		en: "Tickets are no longer available"
	},
	salePaused: {
		"zh-Hant": "目前沒有開放索票的票種",
		en: "No tickets are available right now"
	},
	nextSaleOpensAt: {
		"zh-Hant": "下次開放索票時間：",
		en: "Next tickets available from: "
	},
	loginToViewRegistration: {
		"zh-Hant": "已經報名的人，登入後可以查看報名資料。",
		en: "Already registered? Log in to view your registration."
	},
	stillNoTicket: {
		"zh-Hant": "你還沒有取得門票。",
		en: "You don't have a ticket yet."
	},
	noTicket: {
		"zh-Hant": "你沒有取得這個活動的門票。",
		en: "You don't have a ticket for this event."
	}
};

/** A seat that is kept for the visitor while they fill out the registration form */
type Hold = { ticketId: string; expiresAt: Date; saleEnd?: Date | null };
type Member = { status: "member"; userId: string; hasTicket: boolean; hold: Hold | null; phoneVerified: boolean };
type Visitor = { status: "loading" } | { status: "anonymous" } | Member;

async function loadVisitor(eventId: string): Promise<Visitor> {
	const member: Member = { status: "member", userId: "", hasTicket: false, hold: null, phoneVerified: false };
	try {
		const session = await authAPI.getSession();
		if (!session) return { status: "anonymous" };
		member.userId = session.user.id;
	} catch (error) {
		console.error("Failed to load the session", error);
		return { status: "anonymous" };
	}

	try {
		const registrations = (await registrationsAPI.getAll()).data.filter(registration => registration.event?.id === eventId);
		if (registrations.some(registration => registration.status === "confirmed")) return { ...member, hasTicket: true };
		for (const { status, ticketId, ticket, holdExpiresAt } of registrations) {
			if (status === "pending" && holdExpiresAt) member.hold = { ticketId, expiresAt: holdExpiresAt, saleEnd: ticket.saleEnd };
		}
		member.phoneVerified = (await smsVerificationAPI.getStatus()).data.phoneVerified;
	} catch (error) {
		console.error("Failed to load registrations", error);
	}
	return member;
}

/** Not a link to #tickets: Next.js ignores the history entry that adds, so going back from the form would stay on the form */
function showTickets() {
	const tickets = document.getElementById("tickets");
	tickets?.scrollIntoView();
	tickets?.focus({ preventScroll: true });
}

/** The top of the event page: what the visitor can do right now, depending on the ticket sale and on whether they have a ticket */
export default function Welcome({ event, eventSlug, tickets, now, isUpToDate }: WelcomeProps) {
	const locale = useLocale();
	const router = useRouter();
	const t = getTranslations(locale, welcomeTranslations);

	const [visitor, setVisitor] = useState<Visitor>({ status: "loading" });
	const [referrer, setReferrer] = useState<Referrer | null>(null);
	const [isLeaving, setIsLeaving] = useState(false);
	const [isReferralOpen, setIsReferralOpen] = useState(false);

	const eventId = event.id;
	const hasReferralAPI = event.salePhase !== undefined;
	const hasTicket = visitor.status === "member" && visitor.hasTicket;
	const stage = getEventStage(event, hasTicket, now);
	const phase = currentSalePhase(event, now);
	const hold = visitor.status === "member" ? visitor.hold : null;
	const holdNow = useServerTime([hold?.expiresAt]);
	// The form turns people away once the sale of their ticket has ended
	const heldSeat = hold && hold.expiresAt > holdNow && !isTicketExpired(hold, now) && stage !== "legacy" ? hold : null;

	// Sharing is the point during pre-registration. Once tickets are available they come first, so the code is folded away
	// and not even requested: that is when the backend is busiest.
	const showReferral = visitor.status === "member" && stage === "preRegistration";
	const canOpenReferral = visitor.status === "member" && !showReferral && phase !== null && phase !== "upcoming";
	const { referral, retry } = useMyReferral(isUpToDate && (showReferral || (canOpenReferral && isReferralOpen)) ? event : null);

	useEffect(() => {
		let cancelled = false;

		async function load() {
			const loaded = await loadVisitor(eventId);
			if (cancelled) return;
			if (loaded.status === "member") claimStoredReferral(eventSlug, loaded.userId);
			setVisitor(loaded);
			const loadedReferrer = await getReferrer(eventSlug, eventId, { isSignedIn: loaded.status === "member", hasReferralAPI });
			if (!cancelled) setReferrer(loadedReferrer);
		}

		void load();

		return () => {
			cancelled = true;
		};
	}, [eventId, eventSlug, hasReferralAPI]);

	if (visitor.status === "loading") {
		return (
			<section className="flex flex-col items-center gap-3 pb-4" aria-busy="true" aria-label={t.loading}>
				<div className="h-8 w-64 max-w-full animate-pulse rounded-md bg-muted" />
				<div className="h-9 w-28 animate-pulse rounded-md bg-muted" />
			</section>
		);
	}

	const isMember = visitor.status === "member";
	const saleStart = nextSaleStart(event, now);
	const saleOver = isSaleOver(event, now);
	// When the tickets couldn't be loaded, don't claim that they are gone
	const canClaim = !tickets || hasAvailableTicket(tickets, { invited: false }, now);

	let title: string;
	let lines: (string | null)[] = [];
	let loginLabel = t.login;
	const saleStartLine = saleStart && t.saleOpensAt + formatTaiwanDateTime(saleStart, locale);
	const nextSaleLine = saleStart && t.nextSaleOpensAt + formatTaiwanDateTime(saleStart, locale);
	const invitedTicketLine = hasAvailableTicket(tickets ?? [], { invited: true }, now) ? t.invitedTicket : null;

	switch (stage) {
		case "registered":
			title = t.registeredWelcome;
			break;
		case "legacy":
			title = isMember ? t.loggedInWelcome : t.loginToRegister;
			lines = [isMember && visitor.phoneVerified ? t.loggedInWelcomeDescription : null];
			break;
		case "beforeSale":
			title = isMember ? t.welcomeBack : t.loginToRegister;
			lines = [saleStartLine ?? (isMember ? t.notOnSaleYet : null), invitedTicketLine];
			break;
		case "beforePreRegistration":
			title = t.preRegistrationSoon;
			lines = [
				event.preRegistrationStart ? t.preRegistrationOpensAt + formatTaiwanDateTime(event.preRegistrationStart, locale) : null,
				isMember ? t.preRegistrationSoonMember : t.preRegistrationSoonAnonymous,
				saleStartLine,
				invitedTicketLine
			];
			break;
		case "preRegistration":
			title = isMember ? t.welcomeBack : t.preRegistrationOpen;
			lines = isMember ? [t.preRegistrationMember, saleStartLine, invitedTicketLine] : [t.preRegistrationAnonymous, t.notATicket, saleStartLine, invitedTicketLine];
			loginLabel = t.loginOrSignUp;
			break;
		case "open":
			if (canClaim) {
				title = isMember ? t.noTicketYet : t.loginToRegister;
				lines = [isMember ? t.claimDescription : null];
			} else {
				title = isMember ? t.noTicketYet : t.allSoldOut;
				lines = [isMember ? t.allSoldOut : t.loginToViewRegistration, nextSaleLine, invitedTicketLine];
			}
			break;
		case "closed":
			title = saleOver ? t.saleOver : t.salePaused;
			lines = [nextSaleLine, isMember ? (saleOver ? t.noTicket : t.stillNoTicket) : t.loginToViewRegistration, invitedTicketLine];
			break;
	}

	if (heldSeat) {
		title = t.seatHeld;
		lines = [t.seatHeldUntil.replace("{time}", formatTaiwanDateTime(heldSeat.expiresAt, locale))];
	}

	function continueRegistration({ ticketId }: Hold) {
		setIsLeaving(true);
		// The form reads the ticket from this browser, but the seat may have been taken on another device
		const selection = readStoredTicketSelection();
		if (selection?.ticketId !== ticketId || selection.eventId !== eventId) writeStoredTicketSelection({ ticketId, eventId });
		router.push(`/${eventSlug}/form`);
	}

	return (
		<section className="pb-4 text-center">
			{referrer && !hasTicket && (
				<div className="mb-6 text-balance">
					<p className="text-2xl text-gray-900 dark:text-gray-100">
						<span className="break-words">{referrer.name || t.friend}</span> {t.referralWelcome}
					</p>
					{!saleOver && (
						<p className="mt-2 text-sm text-gray-700 dark:text-gray-300">
							{t.referralAutofill} <span className="font-mono font-semibold">{referrer.code}</span>
						</p>
					)}
				</div>
			)}

			<h2 className="mb-2 text-2xl text-balance text-gray-900 dark:text-gray-100">{title}</h2>
			<div className="space-y-2 text-balance text-gray-800 dark:text-gray-200">{lines.map(line => line && <p key={line}>{line}</p>)}</div>

			{stage === "registered" && (
				<Button
					isLoading={isLeaving}
					onClick={() => {
						setIsLeaving(true);
						router.push(`/${eventSlug}/success`);
					}}
				>
					{t.viewRegDetail}
				</Button>
			)}

			{!isMember && (
				<Button className="mt-4" onClick={() => router.push(getLoginHref())}>
					{loginLabel}
				</Button>
			)}

			{heldSeat && (
				<Button variant="primary" size="lg" className="mt-4" isLoading={isLeaving} onClick={() => continueRegistration(heldSeat)}>
					{t.continueRegistration}
				</Button>
			)}

			{stage === "open" && isMember && canClaim && !heldSeat && (
				<Button variant="primary" size="lg" className="mt-4" onClick={showTickets}>
					{t.claimTicket}
					<ChevronDown />
				</Button>
			)}

			{showReferral && <ReferralCard className="mt-4" eventSlug={eventSlug} referral={referral} onRetry={retry} showStatusLink />}

			{canOpenReferral && (
				<details className="group mt-6 text-left" onToggle={e => e.currentTarget.open && setIsReferralOpen(true)}>
					<summary className="flex cursor-pointer list-none items-center justify-center gap-1 rounded-md py-2 text-sm font-medium underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
						{t.viewMyReferralCode}
						<ChevronDown size={16} className="transition-transform group-open:rotate-180" />
					</summary>
					<ReferralCard className="mt-2" eventSlug={eventSlug} referral={referral} onRetry={retry} saleOver={saleOver} showStatusLink />
				</details>
			)}

			{isMember && !hasTicket && !visitor.phoneVerified && !saleOver && (
				<div className="mt-6 text-yellow-800 dark:text-yellow-500">
					<p>{t.haveNotVerifySMS1}</p>
					<p>{t.haveNotVerifySMS2}</p>
					<Button className="mt-3" onClick={() => router.push("/verify")}>
						{t.verifyNow}
					</Button>
				</div>
			)}
		</section>
	);
}
