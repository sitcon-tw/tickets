import { isHttpStatus } from "@/lib/types/client";
import { dropReferralCode, getPendingReferralCode, readStoredReferral, resolveFormReferralCode, settleReferralCode } from "@/lib/utils/referral-link";
import { authAPI, referralsAPI } from "./endpoints";

const inFlight = new Map<string, Promise<void>>();

/** Returns the code that the account has now */
async function save(eventId: string, code: string, openedAt: number, userId: string | undefined): Promise<string> {
	// Nobody knows when a code from before the links were dated was opened, so it doesn't replace one the account already has
	const existingCode = openedAt === 0 && (await referralsAPI.getSource(eventId)).data.referralCode;
	if (existingCode) return existingCode;

	// Someone else may have signed in, in another tab, since the page found out who this is. The code is not for them.
	const session = await authAPI.getSession({ skipAuthRedirect: true });
	if (!session || session.user.id !== userId) throw new Error("Someone else is signed in now");
	await referralsAPI.updateSource(eventId, { code });
	return code;
}

/**
 * Saves the code of the referral link a visitor came from on their account, so it is there on their other devices too.
 * Nothing depends on this: a code that can't be used is dropped quietly, and after any other failure (also when the
 * visitor is not signed in any more) the code stays in this browser for the next time.
 * Only for someone who is signed in, after `claimStoredReferral`, and with a backend that tells the `salePhase`.
 */
export function saveReferralSource(eventSlug: string, eventId: string): Promise<void> {
	const { links, userId } = readStoredReferral(eventSlug);
	const link = links?.[0];
	if (!link?.code) return Promise.resolve();

	const { code, openedAt } = link;
	const key = `${eventId}:${code}`;
	const running = inFlight.get(key);
	if (running) return running;

	const request = save(eventId, code, openedAt, userId)
		.then(accountCode => settleReferralCode(eventSlug, code, accountCode))
		.catch((error: unknown) => {
			if (isHttpStatus(error, 422) || isHttpStatus(error, 400)) {
				dropReferralCode(eventSlug, code);
				// An earlier link may be left to save
				return getPendingReferralCode(eventSlug) === code ? undefined : saveReferralSource(eventSlug, eventId);
			}
			console.warn("The referral code is not saved on the account yet:", error);
		})
		.finally(() => inFlight.delete(key));
	inFlight.set(key, request);
	return request;
}

/** The code saved on the account, null when there is none */
async function getAccountReferralCode(eventId: string): Promise<string | null> {
	try {
		return (await referralsAPI.getSource(eventId)).data.referralCode;
	} catch (error) {
		// The other failures that may pass have been retried already
		if (!isHttpStatus(error, 500)) throw error;
		await new Promise(resolve => setTimeout(resolve, 1000));
		return (await referralsAPI.getSource(eventId)).data.referralCode;
	}
}

/**
 * The code to fill in on the registration form, along with the one on the account. Undefined when the account can't be read
 * and this browser doesn't know the code either, so that the form can tell. Same conditions as `saveReferralSource`.
 */
export async function loadFormReferralCode(eventSlug: string, eventId: string): Promise<string | undefined> {
	await saveReferralSource(eventSlug, eventId);
	let accountCode: string | null | undefined;
	try {
		accountCode = await getAccountReferralCode(eventId);
	} catch (error) {
		console.warn("Failed to load the referral code of this account:", error);
	}
	return resolveFormReferralCode(readStoredReferral(eventSlug), accountCode, Date.now());
}

/** `hasReferralAPI`: whether the backend tells the event's `salePhase`. An older one can't keep the code on the account. */
type ReferrerOptions = { isSignedIn: boolean; hasReferralAPI: boolean };

/** The friend whose referral link someone came from; `name` is null when it can't be looked up */
export type Referrer = { code: string; name: string | null };

/**
 * Who invited the visitor, or null when they didn't come from a referral link. This is the code the registration form will
 * fill in, which is not always the one in the URL: a newer link may have been opened, or the visitor removed the code.
 * For someone who is signed in, a new link is saved on the account first.
 */
export async function getReferrer(eventSlug: string, eventId: string, options: ReferrerOptions): Promise<Referrer | null> {
	const hasAccount = options.isSignedIn && options.hasReferralAPI;
	const cameFromLink = getPendingReferralCode(eventSlug) !== null || new URLSearchParams(window.location.search).has("ref");
	if (hasAccount) await saveReferralSource(eventSlug, eventId);
	if (!cameFromLink) return null;

	let code = resolveFormReferralCode(readStoredReferral(eventSlug), null, Date.now());
	try {
		const account = hasAccount ? (await referralsAPI.getSource(eventId)).data : null;
		code = resolveFormReferralCode(readStoredReferral(eventSlug), account?.referralCode ?? null, Date.now());
		if (!code) return null;
		if (code === account?.referralCode) return { code, name: account.referrerName || null };

		const { data } = await referralsAPI.validate({ code, eventId });
		if (data.isValid) return { code, name: data.referrerName || null };
		// An older backend also calls a code invalid while its owner has no ticket
		if (!options.hasReferralAPI || getPendingReferralCode(eventSlug) !== code) return null;
		dropReferralCode(eventSlug, code);
		const earlierCode = getPendingReferralCode(eventSlug);
		return earlierCode && earlierCode !== code ? await getReferrer(eventSlug, eventId, options) : null;
	} catch (error) {
		console.error("Failed to look up the referrer:", error);
		return code ? { code, name: null } : null;
	}
}
