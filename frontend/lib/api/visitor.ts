import { claimStoredReferral } from "@/lib/utils/referral-link";
import { authAPI, registrationsAPI, smsVerificationAPI } from "./endpoints";

/** A seat that is kept for the visitor while they fill out the registration form */
export type Hold = { ticketId: string; expiresAt: Date; saleEnd?: Date | null };
/** `hasTicket` is null when their registrations couldn't be loaded, so nobody knows; then there is no `hold` either */
type Member = { status: "member"; hasTicket: boolean | null; hold: Hold | null; phoneVerified: boolean };
export type Visitor = { status: "anonymous" } | Member;

/** Who is looking at the event page, and whether they have a ticket for it. Claims the referral link they came from. */
export async function loadVisitor(eventSlug: string, eventId: string): Promise<Visitor> {
	const member: Member = { status: "member", hasTicket: false, hold: null, phoneVerified: false };
	try {
		const session = await authAPI.getSession();
		if (!session) return { status: "anonymous" };
		// Right away: the rest can take a while, and someone else may sign in meanwhile
		claimStoredReferral(eventSlug, session.user.id);
	} catch (error) {
		console.error("Failed to load the session", error);
		return { status: "anonymous" };
	}

	try {
		const registrations = (await registrationsAPI.getAll()).data.filter(registration => registration.event?.id === eventId);
		if (registrations.some(registration => registration.status === "confirmed")) return { ...member, hasTicket: true };
		for (const { status, ticketId, ticket, holdExpiresAt } of registrations) {
			if (status === "pending" && holdExpiresAt) member.hold = { ticketId, expiresAt: holdExpiresAt, saleEnd: ticket.saleEnd };
		}
	} catch (error) {
		console.error("Failed to load registrations", error);
		return { ...member, hasTicket: null };
	}

	try {
		member.phoneVerified = (await smsVerificationAPI.getStatus()).data.phoneVerified;
	} catch (error) {
		console.error("Failed to load the phone verification status", error);
	}
	return member;
}
