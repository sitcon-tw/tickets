import { describe, expect, it } from "vitest";
import { stripInlineMarkdown } from "../src/markdown";

describe("stripInlineMarkdown", () => {
	it.each([
		["**Name**", "Name"],
		["__Name__", "Name"],
		["*Name*", "Name"],
		["_Name_", "Name"],
		["~~old~~ new", "old new"],
		["Use `code` here", "Use code here"],
		["Read the [Code of Conduct](https://sitcon.org/coc) first", "Read the Code of Conduct first"],
		["![logo](https://example.com/a.png) Sponsor", "logo Sponsor"],
		["***Very*** important", "Very important"],
		["**粗體** 與 *斜體*", "粗體 與 斜體"],
		["Line one\nline two", "Line one line two"],
		["<https://sitcon.org>", "https://sitcon.org"]
	])("strips %j", (input, expected) => {
		expect(stripInlineMarkdown(input)).toBe(expected);
	});

	it.each(["Plain title", "snake_case_name", "2 * 3 = 6", "A * B", "電子郵件", "Price: $100"])("leaves %j untouched", input => {
		expect(stripInlineMarkdown(input)).toBe(input);
	});

	it("keeps escaped characters literal", () => {
		expect(stripInlineMarkdown("\\*not emphasis\\*")).toBe("*not emphasis*");
		expect(stripInlineMarkdown("`**raw**`")).toBe("**raw**");
	});

	it("handles empty values", () => {
		expect(stripInlineMarkdown("")).toBe("");
		expect(stripInlineMarkdown(undefined)).toBe("");
		expect(stripInlineMarkdown(null)).toBe("");
	});
});
