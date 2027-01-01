import { z } from "zod/v4";

/**
 * What this browser knows about the referral code of an event, until the visitor registers:
 * the link they came from, and what they did with the code in the registration form.
 */
const StoredLinkSchema = z.object({
	/** Code of the last link, until it is saved on the account; "" = nothing left to save */
	code: z.string().optional().catch(undefined),
	/** When that link was opened */
	openedAt: z.number().optional().catch(undefined)
});

const StoredReferralSchema = StoredLinkSchema.extend({
	/** The link before the last one, which counts again when the last one turns out to be unusable */
	previous: StoredLinkSchema.optional().catch(undefined),
	/** What the visitor entered in the form; "" = they removed the code on purpose */
	typed: z.string().optional().catch(undefined),
	typedAt: z.number().optional().catch(undefined)
});
type StoredReferral = z.infer<typeof StoredReferralSchema>;

/** Until this was kept per event there was one code for the whole site. Only read, as it may belong to another event. */
const LEGACY_KEY = "referralCode";
const storageKey = (eventSlug: string) => `referral:v1:${eventSlug}`;

/** As long as the autosaved answers of the form */
const TYPED_CODE_LIFETIME_MS = 24 * 60 * 60 * 1000;
const MAX_CODE_LENGTH = 32;

/** Fired on `window` when a stored code changes, so that the login links can follow */
export const REFERRAL_STORED_EVENT = "referralstored";

/** The code as the backend stores it, or null when it can't be one */
export function normalizeReferralCode(input: string | null | undefined): string | null {
	const code = input?.trim().toUpperCase();
	return code && code.length <= MAX_CODE_LENGTH ? code : null;
}

export function readStoredReferral(eventSlug: string): StoredReferral {
	try {
		const parsed = StoredReferralSchema.safeParse(JSON.parse(localStorage.getItem(storageKey(eventSlug)) ?? "{}"));
		return parsed.success ? parsed.data : {};
	} catch {
		return {};
	}
}

function updateStoredReferral(eventSlug: string, changes: StoredReferral): void {
	try {
		localStorage.setItem(storageKey(eventSlug), JSON.stringify({ ...readStoredReferral(eventSlug), ...changes }));
		window.dispatchEvent(new Event(REFERRAL_STORED_EVENT));
	} catch (error) {
		console.warn("Unable to access localStorage", error);
	}
}

const rememberedLinks = new Set<string>();

/**
 * Remembers the `?ref=` code of the current URL. The link opened last wins, so this has to tell opening a link from
 * showing the same page again: reloading or going back must not replace a link opened since then in another tab.
 */
export function rememberReferralLink(eventSlug: string): void {
	if (readStoredReferral(eventSlug).code === undefined) {
		try {
			const legacyCode = normalizeReferralCode(localStorage.getItem(LEGACY_KEY));
			if (legacyCode) updateStoredReferral(eventSlug, { code: legacyCode });
		} catch (error) {
			console.warn("Unable to access localStorage", error);
		}
	}

	const code = normalizeReferralCode(new URLSearchParams(window.location.search).get("ref"));
	const link = `${eventSlug}:${code}`;
	if (!code || rememberedLinks.has(link)) return;
	rememberedLinks.add(link);

	const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
	if (navigation?.type === "reload" || navigation?.type === "back_forward") return;
	const { code: previousCode, openedAt } = readStoredReferral(eventSlug);
	updateStoredReferral(eventSlug, { code, openedAt: Date.now(), previous: { code: previousCode, openedAt } });
}

/** The code of the last link that is not saved on the account yet */
export const getPendingReferralCode = (eventSlug: string): string | null => readStoredReferral(eventSlug).code || null;

/** The code is saved on the account: don't send it again. Leaves a newer one alone. */
export function settleReferralCode(eventSlug: string, code: string): void {
	if (getPendingReferralCode(eventSlug) === code) updateStoredReferral(eventSlug, { code: "", previous: undefined });
}

/**
 * The code can't be used. That is often someone's own link, opened to see where it leads, so it must be as if they never
 * had opened it: an earlier link and what they entered in the form still count.
 */
export function dropReferralCode(eventSlug: string, code: string): void {
	const { code: storedCode, previous } = readStoredReferral(eventSlug);
	if (storedCode === code) updateStoredReferral(eventSlug, { code: previous?.code ?? "", openedAt: previous?.openedAt, previous: undefined });
}

/** Remembers what the visitor entered in the form, also when they removed the code */
export const storeTypedReferralCode = (eventSlug: string, typed: string): void => updateStoredReferral(eventSlug, { typed, typedAt: Date.now() });

/** Forgets everything once the visitor has registered */
export function clearStoredReferral(eventSlug: string): void {
	try {
		localStorage.removeItem(storageKey(eventSlug));
		localStorage.removeItem(LEGACY_KEY);
	} catch (error) {
		console.warn("Unable to access localStorage", error);
	}
}

/**
 * The code to fill in on the registration form: the link the visitor just opened, then what they entered in the form
 * before, then the code saved on their account.
 */
export function resolveFormReferralCode({ code, openedAt = 0, typed, typedAt = 0 }: StoredReferral, accountCode: string | null, now: number): string {
	if (typed !== undefined && typedAt >= openedAt && now - typedAt < TYPED_CODE_LIFETIME_MS) return typed;
	return code || accountCode || "";
}

export const buildReferralUrl = (origin: string, locale: string, eventSlug: string, code: string): string => `${origin}/${locale}/${encodeURIComponent(eventSlug)}?ref=${encodeURIComponent(code)}`;
