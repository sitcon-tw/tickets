/**
 * Event theme types and schemas
 *
 * Themes (key visuals) are coded in the frontend under `frontend/themes/`. This list is the
 * source of truth for which theme ids exist, so the backend can validate what admins pick.
 * An event without a theme (null) uses the default look.
 */

import { z } from "zod/v4";

/** Every theme id the frontend ships. Add a new id here, then register it in `frontend/themes/registry.ts`. */
export const EVENT_THEME_IDS = ["sitcon-2027"] as const;

/** A theme id that exists in code (used when writing). */
export const EventThemeIdSchema = z.enum(EVENT_THEME_IDS);
export type EventThemeId = z.infer<typeof EventThemeIdSchema>;

/** Type guard for values read back from the database, which may name a theme that has since been removed */
export function isEventThemeId(value: unknown): value is EventThemeId {
	return EventThemeIdSchema.safeParse(value).success;
}
