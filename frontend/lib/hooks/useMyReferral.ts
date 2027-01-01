"use client";

import { referralsAPI } from "@/lib/api/endpoints";
import { isHttpStatus } from "@/lib/types/client";
import type { PublicEventDetail } from "@sitcontix/types";
import { useCallback, useEffect, useState } from "react";

export type MyReferralState =
	| { status: "loading" }
	| { status: "ready"; code: string; hasTicket: boolean }
	/** Codes are not given out yet */
	| { status: "unavailable" }
	/** Staff turned the code off */
	| { status: "disabled" }
	| { status: "failed" };

/**
 * The signed-in user's own referral code. Loads once `event` is set; the first time, this creates the code.
 * An older backend (without `salePhase`) only knows the codes of registrations, so pass the registration where there is one.
 */
export function useMyReferral(event: Pick<PublicEventDetail, "id" | "salePhase"> | null, registrationId: string | null = null): { referral: MyReferralState; retry: () => void } {
	const [referral, setReferral] = useState<MyReferralState>({ status: "loading" });
	const [attempt, setAttempt] = useState(0);
	const eventId = event?.id;
	const isLegacy = event?.salePhase === undefined;

	useEffect(() => {
		if (!eventId) return;
		let cancelled = false;

		async function load(id: string): Promise<MyReferralState> {
			try {
				if (isLegacy) {
					if (!registrationId) return { status: "unavailable" };
					return { status: "ready", code: (await referralsAPI.getReferralLink(registrationId)).data.referralCode, hasTicket: true };
				}
				const { data } = await referralsAPI.getMine(id);
				return data.available && data.referralCode ? { status: "ready", code: data.referralCode, hasTicket: data.hasTicket } : { status: "unavailable" };
			} catch (error) {
				console.error("Failed to load the referral code:", error);
				return { status: isHttpStatus(error, 404) ? "disabled" : "failed" };
			}
		}

		void load(eventId).then(loaded => {
			if (!cancelled) setReferral(loaded);
		});
		return () => {
			cancelled = true;
		};
	}, [eventId, isLegacy, registrationId, attempt]);

	const retry = useCallback(() => {
		setReferral({ status: "loading" });
		setAttempt(count => count + 1);
	}, []);

	return { referral, retry };
}
