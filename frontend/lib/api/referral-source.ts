import { isHttpStatus } from "@/lib/types/client";
import { dropReferralCode, getPendingReferralCode, readStoredReferral, settleReferralCode } from "@/lib/utils/referral-link";
import { referralsAPI } from "./endpoints";

const inFlight = new Map<string, Promise<void>>();

async function save(eventId: string, code: string, openedAt: number | undefined): Promise<void> {
	// Nobody knows when a code from before the links were dated was opened, so it doesn't replace one the account already has
	if (openedAt === undefined && (await referralsAPI.getSource(eventId)).data.referralCode) return;
	await referralsAPI.updateSource(eventId, { code });
}

/**
 * Saves the code of the referral link a visitor came from on their account, so it is there on their other devices too.
 * Nothing depends on this: a code that can't be used is dropped quietly, and after any other failure (also when the
 * visitor is not signed in any more) the code stays in this browser for the next time. Only call this for someone who is signed in.
 */
export function saveReferralSource(eventSlug: string, eventId: string): Promise<void> {
	const { code, openedAt } = readStoredReferral(eventSlug);
	if (!code) return Promise.resolve();

	const key = `${eventId}:${code}`;
	const running = inFlight.get(key);
	if (running) return running;

	const request = save(eventId, code, openedAt)
		.then(() => settleReferralCode(eventSlug, code))
		.catch((error: unknown) => {
			if (isHttpStatus(error, 422) || isHttpStatus(error, 400)) {
				dropReferralCode(eventSlug, code);
				// An earlier link may be left to save
				const earlierCode = getPendingReferralCode(eventSlug);
				return earlierCode && earlierCode !== code ? saveReferralSource(eventSlug, eventId) : undefined;
			}
			console.warn("The referral code is not saved on the account yet:", error);
		})
		.finally(() => inFlight.delete(key));
	inFlight.set(key, request);
	return request;
}
