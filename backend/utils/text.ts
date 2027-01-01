import type { Prisma } from "#prisma/generated/prisma/client";

/**
 * Convert an unknown value to text. Behaves like `String()` for primitives and arrays,
 * but serializes plain objects as JSON instead of "[object Object]".
 */
export const toText = (value: unknown): string => {
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint" || typeof value === "symbol") return value.toString();
	if (value === null || value === undefined) return String(value);
	if (Array.isArray(value)) return value.map(item => (item === null || item === undefined ? "" : toText(item))).join(",");
	if (value instanceof Date) return value.toString();
	return JSON.stringify(value) ?? "";
};

/** Text of a localized JSON field: the given locale, then en, zh-Hant and any other translation. A blank translation counts as missing. */
export const getLocalizedValue = (field: Prisma.JsonValue | undefined, locale = "zh-Hant"): string => {
	if (!field) return "";
	if (typeof field !== "object" || Array.isArray(field)) return toText(field);
	const translations = [field[locale], field["en"], field["zh-Hant"], ...Object.values(field)];
	return translations.map(text => toText(text ?? "")).find(text => text.trim()) ?? "";
};
