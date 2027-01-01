import { getServerSession } from "@/lib/api/server-auth";
import { getServerEvent, getServerMyReferralStats, getServerReferralRanking, getServerReferralStats, getServerRegistrations } from "@/lib/api/server-endpoints";
import type { MyReferralStats } from "@sitcontix/types";
import { redirect } from "next/navigation";
import { generateMetadata as generateEventMetadata } from "../layout";
import { findEventRegistration } from "../registration-utils";
import ReferralStatus from "./referral-status-client";

export function generateMetadata(props: Parameters<typeof generateEventMetadata>[0]) {
	return generateEventMetadata(props);
}

type ReferralStatusRoutePageProps = {
	params: Promise<{ locale: string; event: string }>;
};

/** An older backend only has these per registration, so people without one are sent home as before */
async function getStatsByRegistration(eventId: string, locale: string): Promise<MyReferralStats | null> {
	const registrations = await getServerRegistrations();
	if (!registrations) return null;
	const registration = findEventRegistration(registrations, eventId);
	if (!registration) redirect(`/${locale}/`);
	const stats = await getServerReferralStats(registration.id);
	return stats && { ...stats, hasTicket: true };
}

export default async function ReferralStatusRoutePage({ params }: ReferralStatusRoutePageProps) {
	const { locale, event } = await params;
	const foundEvent = await getServerEvent(event);
	if (!foundEvent) {
		redirect(`/${locale}/`);
	}

	const [stats, rankingData] = await Promise.all([
		foundEvent.salePhase ? getServerMyReferralStats(foundEvent.id) : getStatsByRegistration(foundEvent.id, locale),
		getServerReferralRanking(foundEvent.id, 50)
	]);
	if (!stats && !(await getServerSession())?.user) {
		redirect(`/${locale}/login/?returnUrl=${encodeURIComponent(`/${locale}/${event}/referral-status`)}`);
	}

	return <ReferralStatus event={foundEvent} initialStats={stats} initialRankingData={rankingData} />;
}
