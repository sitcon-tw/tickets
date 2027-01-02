import { z } from "zod/v4";

/**
 * What this browser knows about the referral code of an event, until the visitor registers or signs out:
 * the links they came from, and what they did with the code in the registration form.
 */
const StoredReferralSchema = z.object({
	/**
	 * The referral links that were opened, newest first. Older ones count again when a newer one turns out to be unusable.
	 * `code` is "" once it is saved on the account; `openedAt` is 0 when nobody knows.
	 */
	links: z
		.array(z.object({ code: z.string(), openedAt: z.number() }))
		.optional()
		.catch(undefined),
	/** What the visitor entered in the form; "" = they removed the code on purpose */
	typed: z.string().optional().catch(undefined),
	typedAt: z.number().optional().catch(undefined),
	/** The code that was saved on the account from this browser, for when the account can't be read */
	accountCode: z.string().optional().catch(undefined),
	/** Who was signed in when this was last used, and when that was */
	userId: z.string().optional().catch(undefined),
	usedAt: z.number().optional().catch(undefined)
});
type StoredReferral = z.infer<typeof StoredReferralSchema>;

/** Until this was kept per event there was one code for the whole site. Only read, as it may belong to another event. */
const LEGACY_KEY = "referralCode";
const KEY_PREFIX = "referral:v1:";
const storageKey = (eventSlug: string) => `${KEY_PREFIX}${eventSlug}`;

/** As long as the autosaved answers of the form */
const TYPED_CODE_LIFETIME_MS = 24 * 60 * 60 * 1000;
const MAX_CODE_LENGTH = 32;
const MAX_LINKS = 5;

/** Fired on `window` when a stored code changes, so that the login links can follow */
export const REFERRAL_STORED_EVENT = "referralstored";

/** Runs something that needs the browser's storage, which can be full or turned off. Referral codes are an extra, so that is no reason to fail. */
function withStorage<T>(action: () => T, fallback: T): T {
	try {
		return action();
	} catch (error) {
		console.warn("Unable to access the browser's storage", error);
		return fallback;
	}
}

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
	withStorage(() => {
		localStorage.setItem(storageKey(eventSlug), JSON.stringify({ ...readStoredReferral(eventSlug), ...changes }));
		window.dispatchEvent(new Event(REFERRAL_STORED_EVENT));
	}, undefined);
}

const linksOnThisPage = new Set<string>();

const handledKey = (eventSlug: string, code: string) => `${KEY_PREFIX}${eventSlug}:${code}`;

/** Whether this tab has dealt with the link already. The address bar can go on showing it after that person has signed out. */
export function isReferralLinkHandled(eventSlug: string, input: string | null): boolean {
	const code = normalizeReferralCode(input);
	return code !== null && withStorage(() => sessionStorage.getItem(handledKey(eventSlug, code)) !== null, false);
}

/**
 * Whether the page with this link is only shown again, by reloading or going back, rather than opened. The tab remembers
 * which links it has dealt with, because a page that was reloaded before it had finished loading never got that far.
 */
function isShownAgain(eventSlug: string, code: string): boolean {
	const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
	const isKnown = isReferralLinkHandled(eventSlug, code);
	withStorage(() => sessionStorage.setItem(handledKey(eventSlug, code), "1"), undefined);
	return isKnown && (navigation?.type === "reload" || navigation?.type === "back_forward");
}

/**
 * Remembers the `?ref=` code of the current URL. Call this first thing on a page, the visitor may not wait for it to load.
 * The link opened last wins, so showing a page again must not replace a link opened since then in another tab.
 */
export function rememberReferralLink(eventSlug: string): void {
	let { links } = readStoredReferral(eventSlug);
	if (!links) {
		const legacyCode = normalizeReferralCode(withStorage(() => localStorage.getItem(LEGACY_KEY), null));
		if (legacyCode) {
			links = [{ code: legacyCode, openedAt: 0 }];
			updateStoredReferral(eventSlug, { links });
		}
	}

	const code = normalizeReferralCode(new URLSearchParams(window.location.search).get("ref"));
	const link = `${eventSlug}:${code}`;
	if (!code || linksOnThisPage.has(link)) return;
	linksOnThisPage.add(link);
	if (isShownAgain(eventSlug, code)) return;

	const earlierLinks = (links ?? []).filter(earlier => earlier.code !== code);
	updateStoredReferral(eventSlug, { links: [{ code, openedAt: Date.now() }, ...earlierLinks].slice(0, MAX_LINKS) });
}

/** The code of the last link that is not saved on the account yet */
export const getPendingReferralCode = (eventSlug: string): string | null => readStoredReferral(eventSlug).links?.[0]?.code || null;

/**
 * The code of the last link, unless someone was signed in when it was opened or after that. It is theirs then, and the
 * next one to sign in may be someone else. When it is the same person, the code is still in this browser.
 */
export function getUnclaimedReferralCode(eventSlug: string): string | null {
	const { links, userId, usedAt = 0 } = readStoredReferral(eventSlug);
	const link = links?.[0];
	return link?.code && (userId === undefined || link.openedAt > usedAt) ? link.code : null;
}

/**
 * The link is dealt with: don't send its code again, nor the links before it. Leaves a newer one alone.
 * `accountCode` is what the account has now, which is another code when that one was kept.
 */
export function settleReferralCode(eventSlug: string, code: string, accountCode = code): void {
	const { links = [] } = readStoredReferral(eventSlug);
	const index = links.findIndex(link => link.code === code);
	if (index !== -1) updateStoredReferral(eventSlug, { links: [...links.slice(0, index), { ...links[index], code: "" }], accountCode });
}

/**
 * The code can't be used. That is often someone's own link, opened to see where it leads, so it must be as if they never
 * had opened it: earlier links and what they entered in the form still count.
 */
export function dropReferralCode(eventSlug: string, code: string): void {
	const { links = [] } = readStoredReferral(eventSlug);
	updateStoredReferral(eventSlug, { links: links.filter(link => link.code !== code) });
}

/** Remembers what the visitor entered in the form, also when they removed the code */
export const storeTypedReferralCode = (eventSlug: string, typed: string): void => updateStoredReferral(eventSlug, { typed, typedAt: Date.now() });

/**
 * Call this as soon as it is known who is signed in. Someone else may have used this browser before without signing out.
 * What they left behind is not for this person, except for links opened after them, which may be how this person got here.
 */
export function claimStoredReferral(eventSlug: string, userId: string): void {
	const { userId: previousUserId, usedAt = 0, links } = readStoredReferral(eventSlug);
	const isSomeoneElse = previousUserId !== undefined && previousUserId !== userId;
	updateStoredReferral(eventSlug, {
		...(isSomeoneElse && { links: links?.filter(link => link.openedAt > usedAt), typed: undefined, typedAt: undefined, accountCode: undefined }),
		userId,
		usedAt: Date.now()
	});
}

/** Forgets the event's code once the visitor has registered */
export function clearStoredReferral(eventSlug: string): void {
	withStorage(() => {
		localStorage.removeItem(storageKey(eventSlug));
		localStorage.removeItem(LEGACY_KEY);
	}, undefined);
}

/** Forgets the codes of all events when someone signs out, so that the next person doesn't get them */
export function clearAllStoredReferrals(): void {
	withStorage(() => {
		const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
		for (const key of keys) if (key?.startsWith(KEY_PREFIX)) localStorage.removeItem(key);
		localStorage.removeItem(LEGACY_KEY);
	}, undefined);
}

/**
 * The code to fill in on the registration form: the link the visitor just opened, then what they entered in the form
 * before, then the code saved on their account. `accountCode` is undefined when the account can't be read, and so is the
 * result when nothing in this browser tells the code either.
 */
export function resolveFormReferralCode({ links, typed, typedAt = 0, accountCode: savedCode }: StoredReferral, accountCode: string | null | undefined, now: number): string | undefined {
	const link = links?.[0];
	if (typed !== undefined && typedAt >= (link?.openedAt ?? 0) && now - typedAt < TYPED_CODE_LIFETIME_MS) return typed;
	return link?.code || (accountCode === undefined ? savedCode : (accountCode ?? ""));
}

export const buildReferralUrl = (origin: string, locale: string, eventSlug: string, code: string): string => `${origin}/${locale}/${encodeURIComponent(eventSlug)}?ref=${encodeURIComponent(code)}`;
