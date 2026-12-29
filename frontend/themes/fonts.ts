import type { EventThemeId } from "@sitcontix/types";
import { sitcon2027FontVars } from "./sitcon-2027/fonts";

/**
 * Per-theme CSS custom properties that carry next/font family names into the theme's CSS. Only EventTheme (a server
 * component) imports this, so next/font stays out of the admin and client bundles.
 *
 * Fonts that next/font can't load (e.g. a self-hosted file in public/) can use a plain @font-face in the theme's CSS.
 */
export const eventThemeFontVars: Partial<Record<EventThemeId, Record<`--${string}`, string>>> = {
	"sitcon-2027": sitcon2027FontVars
};
