// Component Props Types
import { PublicEventDetail, PublicTicketListItem, TicketFormField } from "@sitcontix/types";
import React from "react";

// Spinner
export interface SpinnerProps {
	size?: "sm" | "md" | "lg";
	className?: string;
}

// QR Code Popup
export interface QRCodePopupProps {
	isOpen: boolean;
	onClose: () => void;
	qrValue: string;
	useOpass?: boolean;
	opassEventId?: string | null;
}

// Markdown Content
export interface MarkdownContentProps {
	content: string;
	className?: string;
}

// Admin Header
export interface AdminHeaderProps {
	title: string;
	description?: string;
	/** Buttons shown on the right of the title, e.g. the primary "Add" action. */
	actions?: React.ReactNode;
}

// Form Field
export interface FormFieldProps {
	field: TicketFormField;
	/** The current answer; `undefined` when the field has not been answered yet. */
	value: string | boolean | string[] | undefined;
	onValueChange: (fieldId: string, value: string | boolean | string[]) => void;
	pleaseSelectText: string;
	/** Validation message shown under the field. */
	error?: string;
	disabled?: boolean;
}

// Home Components
export interface WelcomeProps {
	event: PublicEventDetail;
	eventSlug: string;
	/** null = failed to load */
	tickets: PublicTicketListItem[] | null;
	/** The server's current time */
	now: Date;
	/** False from the moment the sale moves on until `event` has been loaded again */
	isUpToDate: boolean;
}

export interface TicketsProps {
	eventId: string;
	eventSlug: string;
	/** null = failed to load */
	tickets: PublicTicketListItem[] | null;
	/** The server's current time */
	now: Date;
}

// Button - Note: buttonVariants must be imported from the button component itself
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
	asChild?: boolean;
	isLoading?: boolean;
	variant?: "default" | "outline" | "primary" | "destructive" | "secondary" | "ghost" | "link";
	size?: "default" | "sm" | "lg" | "icon";
}
