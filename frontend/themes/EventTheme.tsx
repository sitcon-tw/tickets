import { resolveEventTheme } from "./registry";

/**
 * Applies an event's theme to the whole page while it is mounted.
 *
 * Nav, Footer and <body> are rendered outside the event layout, so a wrapper element could not reach them. Instead this
 * renders an empty marker, and each theme's CSS is scoped with `:root:has([data-event-theme="<id>"])`. Leaving the
 * event's pages unmounts the marker and the page goes back to the default look.
 */
export function EventTheme({ themeId }: { themeId: string | null | undefined }) {
	const theme = resolveEventTheme(themeId);
	if (!theme) return null;
	return <div data-event-theme={theme.id} hidden aria-hidden="true" />;
}
