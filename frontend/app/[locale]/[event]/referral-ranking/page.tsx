import { getServerEvent, getServerReferralRanking, getServerRegistrations } from "@/lib/api/server-endpoints";
import { redirect } from "next/navigation";
import { generateMetadata as generateEventMetadata } from "../layout";
import { findEventRegistration } from "../registration-utils";
import ReferralRanking from "./referral-ranking-client";

export function generateMetadata(props: Parameters<typeof generateEventMetadata>[0]) {
	return generateEventMetadata(props);
}

type ReferralRankingRoutePageProps = {
	params: Promise<{ locale: string; event: string }>;
};

export default async function ReferralRankingRoutePage({ params }: ReferralRankingRoutePageProps) {
	const { locale, event } = await params;
	const foundEvent = await getServerEvent(event);
	if (!foundEvent) {
		redirect(`/${locale}/`);
	}

	const rankingData = await getServerReferralRanking(foundEvent.id, 50);
	// An older backend can't tell people without a ticket where they stand, so they are sent home as before
	if (rankingData?.currentUserHasTicket === undefined) {
		const registrations = await getServerRegistrations();
		if (registrations && !findEventRegistration(registrations, foundEvent.id)) {
			redirect(`/${locale}/`);
		}
	}

	return <ReferralRanking event={foundEvent} initialRankingData={rankingData} />;
}
