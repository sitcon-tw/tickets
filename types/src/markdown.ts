/**
 * Inline Markdown helpers shared by the frontend and backend.
 *
 * Titles (such as form field names) may contain inline Markdown. Where a title is
 * shown as rich text it is rendered by the frontend; everywhere else (aria labels,
 * CSV exports, emails, confirmation dialogs) it should read as plain text instead.
 */

/**
 * Removes inline Markdown syntax from a single-line title and returns the readable text.
 * Handles images, links, code spans, strong/emphasis, strikethrough and backslash escapes.
 * Text that is not Markdown (e.g. `snake_case`, `2 * 3`) is left untouched.
 */
export function stripInlineMarkdown(text: string | null | undefined): string {
	if (!text) return "";

	const escapes: string[] = [];
	// Protect backslash escapes so the escaped characters are not treated as syntax.
	let result = text.replace(/\\([\\`*_{}[\]()#+\-.!~|<>])/g, (_, char: string) => {
		escapes.push(char);
		return `\uE000${escapes.length - 1}\uE000`;
	});

	const codeSpans: string[] = [];
	result = result.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, __, code: string) => {
		codeSpans.push(code.trim() || code);
		return `\uE001${codeSpans.length - 1}\uE001`;
	});

	result = result
		// Images: keep the alt text
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
		// Links: keep the link text
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		// Autolinks
		.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, "$1");

	// Strong / emphasis / strikethrough. Repeat so nested markers are removed too.
	for (let i = 0; i < 3; i++) {
		const before = result;
		result = result
			.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, (match, marker: string, inner: string, offset: number, whole: string) => (marker === "__" && isWordChar(whole[offset - 1]) ? match : inner))
			.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
			.replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, "$1")
			.replace(/\*(?=[^\s*])([^*])\*/g, "$1")
			.replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_]|[^\s_])_(?![\p{L}\p{N}_])/gu, "$1$2");
		if (result === before) break;
	}

	return result
		.replace(/\uE001(\d+)\uE001/g, (_, index: string) => codeSpans[Number(index)] ?? "")
		.replace(/\uE000(\d+)\uE000/g, (_, index: string) => escapes[Number(index)] ?? "")
		.replace(/\s*\n\s*/g, " ")
		.trim();
}

function isWordChar(char: string | undefined): boolean {
	return !!char && /[\p{L}\p{N}_]/u.test(char);
}
