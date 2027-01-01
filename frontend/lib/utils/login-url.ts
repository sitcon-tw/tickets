import { getPendingReferralCode } from "./referral-link";

/**
 * Where to come back to after signing in: the current page, along with the referral code the visitor came with.
 * The login link arrives by email and may be opened on another device, which doesn't have this browser's storage.
 */
function getReturnUrl({ pathname, search }: Location): string {
	const params = new URLSearchParams(search);
	const code = getPendingReferralCode(pathname.split("/")[2] ?? "");
	if (code) params.set("ref", code);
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
