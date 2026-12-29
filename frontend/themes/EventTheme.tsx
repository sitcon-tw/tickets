import { eventThemeFontVars } from "./fonts";
import { resolveEventTheme } from "./registry";
import { ThemeBackdrop } from "./ThemeBackdrop";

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

	const fontVars = eventThemeFontVars[theme.id];
	// Generated from our own constants (theme id and next/font family names), never from user input
	const fontCss = fontVars
		? `:root:has([data-event-theme="${theme.id}"]){${Object.entries(fontVars)
				.map(([name, value]) => `${name}:${value};`)
				.join("")}}`
		: null;

	return (
		<>
			{fontCss && <style dangerouslySetInnerHTML={{ __html: fontCss }} />}
			<div data-event-theme={theme.id} hidden aria-hidden="true" />
			<ThemeBackdrop themeId={theme.id} />
		</>
	);
}
