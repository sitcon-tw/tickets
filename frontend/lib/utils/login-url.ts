import { getPendingReferralCode, isReferralLinkHandled } from "./referral-link";

/**
 * Where to come back to after signing in: the current page, along with the referral code the visitor came with.
 * The login link arrives by email and may be opened on another device, which doesn't have this browser's storage.
 */
function getReturnUrl({ pathname, search }: Location): string {
	const params = new URLSearchParams(search);
	const eventSlug = pathname.split("/")[2] ?? "";
	const code = getPendingReferralCode(eventSlug);
	if (code) params.set("ref", code);
	// Nothing left to save: the link was for whoever was signed in before, or its code can't be used
	else if (isReferralLinkHandled(eventSlug, params.get("ref"))) params.delete("ref");
	const query = params.toString();
	return query ? `${pathname}?${query}` : pathname;
}

/** Link to the login page (without the locale) that returns to the current page. Only call this in the browser. */
export function getLoginHref(): string {
	const { pathname, search } = window.location;
	// On the login page itself, keep the page to return to
	const returnUrl = pathname.includes("/login") ? new URLSearchParams(search).get("returnUrl") : getReturnUrl(window.location);
	return returnUrl ? `/login/?returnUrl=${encodeURIComponent(returnUrl)}` : "/login/";
}
