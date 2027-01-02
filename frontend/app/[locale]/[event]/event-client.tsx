"use client";

import Tickets from "@/components/home/Tickets";
import Welcome from "@/components/home/Welcome";
import MarkdownContent from "@/components/MarkdownContent";
import PageSpinner from "@/components/PageSpinner";
import SponsorSection from "@/components/sponsors/SponsorSection";
import { getTranslations } from "@/i18n/helpers";
import { eventsAPI } from "@/lib/api/endpoints";
import { useServerTime } from "@/lib/hooks/useServerTime";
import { getLocalizedText } from "@/lib/utils/localization";
import { rememberReferralLink } from "@/lib/utils/referral-link";
import { nextMoment } from "@/lib/utils/sale-phase";
import { serverNow } from "@/lib/utils/server-clock";
import { isSameDayUTC8 } from "@/lib/utils/timezone";
import { resolveEventTheme } from "@/themes/registry";
import type { PublicEventDetail, PublicSponsor, PublicTicketListItem, SponsorSectionTitles } from "@sitcontix/types";
import { Calendar, ExternalLink, MapPin, Users } from "lucide-react";
import { useLocale } from "next-intl";
import Image from "next/image";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useReducer, useState } from "react";

type EventPageState = {
	event: PublicEventDetail | null;
	/** null = failed to load */
	tickets: PublicTicketListItem[] | null;
	/** The server's time when the event and its tickets were loaded */
	loadedAt: Date | null;
	sponsors: PublicSponsor[];
	sponsorTitles: SponsorSectionTitles;
	registrationCount: number;
	eventDescription: string;
	loading: boolean;
	error: string | null;
};
type EventPageAction =
	| {
			type: "loaded";
			event: PublicEventDetail;
			tickets: PublicTicketListItem[] | null;
			loadedAt: Date;
			sponsors: PublicSponsor[];
			sponsorTitles: SponsorSectionTitles;
			registrationCount: number;
			eventDescription: string;
	  }
	| { type: "refreshed"; event: PublicEventDetail; tickets: PublicTicketListItem[]; loadedAt: Date }
	| { type: "refreshFailed"; at: Date }
	| { type: "failed"; error: string };

function eventPageReducer(state: EventPageState, action: EventPageAction): EventPageState {
	switch (action.type) {
		case "loaded":
			return {
				event: action.event,
				tickets: action.tickets,
				loadedAt: action.loadedAt,
				sponsors: action.sponsors,
				sponsorTitles: action.sponsorTitles,
				registrationCount: action.registrationCount,
				eventDescription: action.eventDescription,
				loading: false,
				error: null
			};
		case "refreshed":
			return { ...state, event: action.event, tickets: action.tickets, loadedAt: action.loadedAt };
		case "refreshFailed":
			// The page goes by the times it has; asking again and again would only add to the load
			return { ...state, loadedAt: action.at };
		case "failed":
			return { ...state, loading: false, error: action.error };
		default:
			return state;
	}
}

/**
 * When the sale moves on, every open page loads its data again. Spread out, so that they don't all ask in the same second
 * as the people who are claiming tickets. The page itself doesn't wait for this, it goes by the times it already has.
 */
const getRefreshDelay = () => 1000 + Math.random() * 14_000;

export default function Main() {
	const params = useParams();
	const router = useRouter();
	const locale = useLocale();
	const eventSlug = params.event as string;

	const [{ event, tickets, loadedAt, sponsors, sponsorTitles, registrationCount, eventDescription, loading, error }, dispatchEventPage] = useReducer(eventPageReducer, {
		event: null,
		tickets: null,
		loadedAt: null,
		sponsors: [],
		sponsorTitles: {},
		registrationCount: 0,
		eventDescription: "",
		loading: true,
		error: null
	});
	const [imageSrc, setImageSrc] = useState<string>("");

	const t = getTranslations(locale, {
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
		peopleSignedUp: {
			"zh-Hant": "人已報名",
			en: "people already signed up"
		},
		eventInfo: {
			"zh-Hant": "活動資訊",
			en: "Event Information"
		},
		ticketInfo: {
			"zh-Hant": "票券資訊",
			en: "Ticket Information"
		}
	});

	useEffect(() => {
		async function fetchEvent() {
			try {
				const foundEvent = await eventsAPI.findBySlug(eventSlug);
				if (!foundEvent) {
					dispatchEventPage({ type: "failed", error: t.eventNotFound });
					return;
				}

				const nextLoadedAt = serverNow();

				const nextEventDescription = getLocalizedText(foundEvent.description, locale);

				const statsData = await eventsAPI.getStats(foundEvent.id);
				let nextRegistrationCount = 0;
				if (statsData?.success && statsData.data) {
					nextRegistrationCount = statsData.data.confirmedRegistrations;
				}

				let nextTickets: PublicTicketListItem[] | null = null;
				try {
					nextTickets = (await eventsAPI.getTickets(foundEvent.id)).data;
				} catch (err) {
					console.error("Failed to load tickets:", err);
				}
				// Sponsors are decoration: never let a failure here break the event page.
				let nextSponsors: PublicSponsor[] = [];
				let nextSponsorTitles: SponsorSectionTitles = {};
				try {
					const sponsorsData = await eventsAPI.getSponsors(foundEvent.id);
					if (sponsorsData.success && sponsorsData.data) {
						nextSponsors = sponsorsData.data.sponsors;
						nextSponsorTitles = sponsorsData.data.sectionTitles;
					}
				} catch (err) {
					console.error("Failed to load sponsors:", err);
				}
				dispatchEventPage({
					type: "loaded",
					event: foundEvent,
					tickets: nextTickets,
					loadedAt: nextLoadedAt,
					sponsors: nextSponsors,
					sponsorTitles: nextSponsorTitles,
					registrationCount: nextRegistrationCount,
					eventDescription: nextEventDescription
				});
			} catch (err) {
				console.error("Failed to load event:", err);
				dispatchEventPage({ type: "failed", error: t.failedToLoadEvents });
			}
		}

		rememberReferralLink(eventSlug);
		void fetchEvent();

		const invitationCode = new URLSearchParams(window.location.search).get("inv");
		if (invitationCode) {
			localStorage.setItem("invitationCode", invitationCode);
			router.refresh();
		}
	}, [eventSlug, router, t.eventNotFound, t.failedToLoadEvents, locale]);

	const moments = [event?.preRegistrationStart, event?.saleOpensAt, ...(tickets ?? []).flatMap(ticket => [ticket.saleStart, ticket.saleEnd])];
	const now = useServerTime(moments);
	const nextChange = loadedAt && nextMoment(moments, loadedAt);
	const isUpToDate = !nextChange || nextChange > now;

	useEffect(() => {
		if (isUpToDate) return;
		const timer = setTimeout(async () => {
			try {
				const nextEvent = await eventsAPI.findBySlug(eventSlug);
				if (!nextEvent) throw new Error("The event is gone");
				const nextLoadedAt = serverNow();
				const nextTickets = (await eventsAPI.getTickets(nextEvent.id)).data;
				dispatchEventPage({ type: "refreshed", event: nextEvent, tickets: nextTickets, loadedAt: nextLoadedAt });
			} catch (err) {
				console.error("Failed to refresh the event:", err);
				dispatchEventPage({ type: "refreshFailed", at: serverNow() });
			}
		}, getRefreshDelay());
		return () => clearTimeout(timer);
	}, [isUpToDate, eventSlug]);

	if (loading) {
		return (
			<>
				<PageSpinner />
			</>
		);
	}

	if (error || !event) {
		return (
			<>
				<main className="h-screen flex flex-col items-center justify-center">
					<h1 className="text-4xl font-bold mb-4 text-center text-foreground">{error || t.eventNotFound}</h1>
					<p className="text-center text-muted-foreground">{t.tryToDebug}</p>
				</main>
			</>
		);
	}

	const eventName = getLocalizedText(event.name, locale);
	// The event's own cover wins; otherwise its theme's key visual; otherwise the site default
	const fallbackCover = resolveEventTheme(event.theme)?.cover || "/assets/default.webp";
	const coverImage = imageSrc || event.ogImage || fallbackCover;
	const formatDate = (date: Date) => {
		return date.toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Taipei" });
	};

	return (
		<>
			<main className="pt-18 max-w-6xl mx-auto">
				{/* Cover Image */}
				<div className="relative w-full aspect-video max-h-96 overflow-hidden shadow-lg rounded-b-2xl md:rounded-b-3xl">
					<Image src={coverImage} alt={eventName} fill sizes="(max-width: 1152px) 100vw, 1152px" className="object-cover" priority onError={() => setImageSrc(fallbackCover)} />
				</div>

				{/* Main Container with Shadow */}
				<div className="relative z-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
					<div className="bg-background shadow-2xl rounded-b-xl overflow-hidden">
						{/* Event Info & Welcome - Two containers with rounded bottom */}
						<div className="flex flex-col lg:flex-row lg:gap-8 lg:px-16 sm:px-8">
							{/* Left: Basic Info */}
							<div className="p-6 md:p-8 m-4 mb-0  md:m-0 lg:h-fit lg:shadow-lg rounded-t-2xl lg:rounded-b-4xl lg:rounded-t-none bg-gray-100 dark:bg-gray-900 border-b border-gray-300 dark:border-gray-700 z-10">
								<h1 className="text-3xl md:text-4xl font-bold text-foreground mb-4">{eventName}</h1>
								<div className="space-y-3 text-muted-foreground">
									<div className="flex items-center gap-3">
										<Calendar size={20} className="shrink-0" />
										<span className="text-base">
											{formatDate(event.startDate)}
											{event.endDate && !isSameDayUTC8(event.startDate, event.endDate) && ` - ${formatDate(event.endDate)}`}
										</span>
									</div>

									{getLocalizedText(event.locationText, locale) && (
										<div className="flex items-center gap-3">
											<MapPin size={20} className="shrink-0" />
											{event.mapLink ? (
												<a href={event.mapLink} target="_blank" rel="noopener noreferrer" className="text-base hover:underline text-blue-500 dark:text-blue-400 flex items-center">
													{getLocalizedText(event.locationText, locale)}
													<ExternalLink size={16} className="ml-1" />
												</a>
											) : (
												<span className="text-base">{getLocalizedText(event.locationText, locale)}</span>
											)}
										</div>
									)}

									<div className="flex items-center gap-3 pt-2">
										<Users size={24} className="shrink-0" />
										<div>
											<span className="text-4xl font-bold text-foreground">{registrationCount}</span>
											<span className="text-base ml-2">{t.peopleSignedUp}</span>
										</div>
									</div>
								</div>
							</div>

							{/* Right: Welcome Box */}
							<div className="px-5 pb-8 sm:px-8 m-4 mt-0 md:m-0 shadow-lg rounded-b-4xl bg-gray-200 dark:bg-gray-800 h-fit md:mt-8 pt-16 lg:mt-0 lg:pt-8 lg:min-w-1/2 flex-1">
								<Welcome event={event} eventSlug={eventSlug} tickets={tickets} now={now} isUpToDate={isUpToDate} />
							</div>
						</div>

						{/* Tickets Grid */}
						<div id="tickets" tabIndex={-1} className="scroll-mt-16 outline-none p-6 md:p-8 border-b border-border">
							<Tickets eventId={event.id} eventSlug={eventSlug} tickets={tickets} now={now} />
						</div>

						<SponsorSection sponsors={sponsors} titles={sponsorTitles} placement="after_registration" className="p-6 md:p-8 border-b border-border" />

						{/* Event Information - No border */}
						{eventDescription && (
							<div className="p-6 md:p-8 border-b border-border">
								<h2 className="text-2xl md:text-3xl font-bold mb-6 text-foreground">{t.eventInfo}</h2>
								<div className="prose prose-lg dark:prose-invert max-w-none">
									<MarkdownContent content={eventDescription} />
								</div>
							</div>
						)}

						<SponsorSection sponsors={sponsors} titles={sponsorTitles} placement="after_event_info" className="p-6 md:p-8 border-b border-border" />

						{/* Ticket Information - No border, but borders on individual tickets */}
						{tickets && tickets.length > 0 && (
							<div className="p-6 md:p-8">
								<h2 className="text-2xl md:text-3xl font-bold mb-6 text-foreground">{t.ticketInfo}</h2>
								<div className="space-y-6">
									{tickets.map(ticket => (
										<div key={ticket.id} className="border border-border rounded-lg p-6">
											<h3 className="text-xl font-bold mb-3 text-foreground">{getLocalizedText(ticket.name, locale)}</h3>
											<div className="prose dark:prose-invert max-w-none">
												<MarkdownContent content={getLocalizedText(ticket.description, locale)} />
											</div>
										</div>
									))}
								</div>
							</div>
						)}
					</div>
				</div>
			</main>
		</>
	);
}
