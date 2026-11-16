import { EVENT_THEME_IDS, isEventThemeId, type EventThemeId, type LocalizedText } from "@sitcontix/types";

/**
 * A theme's metadata. Keep this file free of server-only or heavy imports (such as next/font): the admin event editor
 * and the client-side event page both import it. Fonts are registered separately in `themes/fonts.ts`.
 */
export type EventThemeDefinition = {
	id: EventThemeId;
	/** Shown in the admin theme picker */
	name: LocalizedText;
	description?: LocalizedText;
	/** A representative color, shown next to the name in the admin theme picker */
	swatch: string;
	/** Banner image used on the event page when the event has no cover image (ogImage) of its own */
	cover?: string;
};

/**
 * Every coded event theme. Keyed by the ids in `EVENT_THEME_IDS` (types/src/theme.ts), so adding an id there without
 * registering it here, or the other way round, fails to compile.
 *
 * Each theme's styles live in `themes/<id>/theme.css` and are pulled in by `themes/themes.css`.
 */
export const eventThemes = {
	"sitcon-2027": {
		id: "sitcon-2027",
		name: { "zh-Hant": "SITCON 2027", en: "SITCON 2027" },
		description: { "zh-Hant": "宇宙、黑洞與 42：將未知轉譯為資訊", en: "Space, a black hole and 42: translating the unknown into information" },
		swatch: "#ff82c0",
		cover: "/themes/sitcon-2027/kv.webp"
	}
} as const satisfies Record<EventThemeId, EventThemeDefinition>;

/** Themes in the order they appear in the admin picker */
export const eventThemeList: EventThemeDefinition[] = EVENT_THEME_IDS.map(id => eventThemes[id]);

/**
 * Resolve an event's stored theme to a coded theme. Returns null (the default look) when the event has no theme or names
 * a theme that has since been removed from code.
 */
export function resolveEventTheme(themeId: string | null | undefined): EventThemeDefinition | null {
	return isEventThemeId(themeId) ? eventThemes[themeId] : null;
}
