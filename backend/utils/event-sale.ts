import type { Event, Ticket } from "#prisma/generated/prisma/client";
import type { EventSalePhase } from "@sitcontix/types";

type SaleTicket = Pick<Ticket, "isActive" | "hidden" | "requireInviteCode" | "saleStart" | "saleEnd">;

export interface EventSaleStatus {
	salePhase: EventSalePhase;
	/** When the next ticket goes on sale, or null when none is scheduled */
	saleOpensAt: Date | null;
}

/**
 * Where an event is in its ticket sale (see EventSalePhaseSchema), judged by the tickets anyone can take.
 * Invited tickets go on sale long before the others, so they don't count. Selling out doesn't change the phase.
 * The limits are inclusive, like in `resolveTicketPurchase`.
 */
export function getEventSaleStatus(event: Pick<Event, "preRegistrationStart">, tickets: SaleTicket[], now: Date): EventSaleStatus {
	const publicTickets = tickets.filter(ticket => ticket.isActive && !ticket.hidden && !ticket.requireInviteCode);
	const started = publicTickets.filter(ticket => !ticket.saleStart || ticket.saleStart <= now);
	const nextStarts = publicTickets.flatMap(ticket => (ticket.saleStart && ticket.saleStart > now ? [ticket.saleStart.getTime()] : []));
	const saleOpensAt = nextStarts.length > 0 ? new Date(Math.min(...nextStarts)) : null;

	let salePhase: EventSalePhase;
	if (started.some(ticket => !ticket.saleEnd || ticket.saleEnd >= now)) salePhase = "open";
	else if (started.length > 0) salePhase = "closed";
	else if (event.preRegistrationStart && event.preRegistrationStart <= now) salePhase = "preRegistration";
	else salePhase = "upcoming";

	return { salePhase, saleOpensAt };
}

/** Whether a person may see their own referral code. Ticket holders always can, even if the sale was rescheduled. */
export const canViewReferralCode = (salePhase: EventSalePhase, hasTicket: boolean): boolean => hasTicket || salePhase !== "upcoming";
