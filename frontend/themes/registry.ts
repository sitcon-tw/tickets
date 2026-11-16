import { EVENT_THEME_IDS, isEventThemeId, type EventThemeId, type LocalizedText } from "@sitcontix/types";

export type EventThemeDefinition = {
	id: EventThemeId;
	/** Shown in the admin theme picker */
	name: LocalizedText;
	description?: LocalizedText;
	/** A representative color, shown next to the name in the admin theme picker */
	swatch: string;
};

/**
 * Every coded event theme. Keyed by the ids in `EVENT_THEME_IDS` (types/src/theme.ts), so adding an id there without
 * registering it here, or the other way round, fails to compile.
 *
 * Each theme's styles live in `themes/<id>/theme.css` and are pulled in by `themes/themes.css`.
 */
export const eventThemes = {
	example: {
		id: "example",
		name: { "zh-Hant": "範例主題（請替換）", en: "Example theme (replace me)" },
		description: { "zh-Hant": "示範主題系統用的佔位主題", en: "Placeholder that exercises the theme system" },
		swatch: "#0d9488"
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
