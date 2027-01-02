import type { EventSalePhase, PublicEventDetail, PublicTicketListItem } from "@sitcontix/types";

type EventSale = Pick<PublicEventDetail, "salePhase" | "saleOpensAt" | "preRegistrationStart">;
type Moment = Date | null | undefined;

const isPast = (moment: Moment, now: Date) => !!moment && moment <= now;

/**
 * The phase at `now` of an event that was loaded a while ago, so that an open page moves on when pre-registration or the
 * ticket sale starts. Null when the backend does not tell the phase (it is deployed separately and may be older).
 */
export function currentSalePhase({ salePhase, saleOpensAt, preRegistrationStart }: EventSale, now: Date): EventSalePhase | null {
	if (!salePhase) return null;
	if (isPast(saleOpensAt, now)) return "open";
	if (salePhase === "upcoming" && isPast(preRegistrationStart, now)) return "preRegistration";
	return salePhase;
}

/**
 * What the event page tells a visitor. `legacy` is the page as it was before sale phases, for an older backend, and
 * `unknown` is for when nobody knows whether they have a ticket.
 */
export type EventStage = "registered" | "unknown" | "legacy" | "beforeSale" | "beforePreRegistration" | "preRegistration" | "open" | "closed";

export function getEventStage(event: EventSale, hasTicket: boolean | null, now: Date): EventStage {
	if (hasTicket) return "registered";
	if (hasTicket === null) return "unknown";
	const phase = currentSalePhase(event, now);
	if (phase === null) return "legacy";
	if (phase === "upcoming") return event.preRegistrationStart ? "beforePreRegistration" : "beforeSale";
	return phase;
}

/** When the next ticket goes on sale, null when none is scheduled */
export const nextSaleStart = ({ saleOpensAt }: EventSale, now: Date): Date | null => (saleOpensAt && saleOpensAt > now ? saleOpensAt : null);

/** The sale has ended and no other ticket is scheduled, so nobody can get a ticket any more */
export const isSaleOver = (event: EventSale, now: Date): boolean => currentSalePhase(event, now) === "closed" && !nextSaleStart(event, now);

type Ticket = Pick<PublicTicketListItem, "saleStart" | "saleEnd" | "available" | "requireInviteCode">;

export const isTicketNotYetAvailable = ({ saleStart }: Pick<Ticket, "saleStart">, now: Date): boolean => !!saleStart && saleStart > now;
export const isTicketExpired = ({ saleEnd }: Pick<Ticket, "saleEnd">, now: Date): boolean => !!saleEnd && saleEnd < now;
export const isTicketSoldOut = ({ available }: Pick<Ticket, "available">): boolean => available <= 0;

/** Whether a ticket can be picked right now: one that anyone can take, or one that needs an invitation code */
export const hasAvailableTicket = (tickets: Ticket[], { invited }: { invited: boolean }, now: Date): boolean =>
	tickets.some(ticket => ticket.requireInviteCode === invited && !isTicketNotYetAvailable(ticket, now) && !isTicketExpired(ticket, now) && !isTicketSoldOut(ticket));

/** The first moment after `now` */
export function nextMoment(moments: Moment[], now: Date): Date | null {
	const times = moments.flatMap(moment => (moment && moment > now ? [moment.getTime()] : []));
	return times.length > 0 ? new Date(Math.min(...times)) : null;
}
