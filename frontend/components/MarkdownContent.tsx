"use client";

import { MarkdownContentProps } from "@/lib/types/components";
import { marked, type Tokens } from "marked";
import Image from "next/image";
import { useMemo } from "react";

type MarkdownToken = Tokens.Generic;

function safeUrl(url: string | undefined) {
	if (!url) return "";
	try {
		const parsed = new URL(url, "https://example.com");
		return ["http:", "https:", "mailto:", "tel:"].includes(parsed.protocol) ? url : "";
	} catch {
		return "";
	}
}

type InlineTokensProps = {
	tokens: MarkdownToken[] | undefined;
	fallback: string;
	keyPrefix: string;
	/** Compact mode for titles: images render as their alt text and links open in a new tab. */
	compact?: boolean;
};

function InlineTokens({ tokens, fallback, keyPrefix, compact = false }: InlineTokensProps): React.ReactNode {
	if (!tokens) return fallback;

	return tokens.map((token, index) => {
		const key = `${keyPrefix}-${index}`;
		switch (token.type) {
			case "text":
				return token.tokens ? <InlineTokens key={key} tokens={token.tokens} fallback={token.text} keyPrefix={key} /> : token.text;
			case "escape":
				return token.text;
			case "strong":
				return (
					<strong key={key}>
						<InlineTokens tokens={token.tokens} fallback={token.text} keyPrefix={key} compact={compact} />
					</strong>
				);
			case "em":
				return (
					<em key={key}>
						<InlineTokens tokens={token.tokens} fallback={token.text} keyPrefix={key} compact={compact} />
					</em>
				);
			case "codespan":
				return <code key={key}>{token.text}</code>;
			case "br":
				return <br key={key} />;
			case "del":
				return (
					<del key={key}>
						<InlineTokens tokens={token.tokens} fallback={token.text} keyPrefix={key} compact={compact} />
					</del>
				);
			case "link": {
				const href = safeUrl(token.href);
				return href ? (
					<a key={key} href={href} {...(compact ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
						<InlineTokens tokens={token.tokens} fallback={token.text} keyPrefix={key} compact={compact} />
					</a>
				) : (
					<span key={key}>
						<InlineTokens tokens={token.tokens} fallback={token.text} keyPrefix={key} compact={compact} />
					</span>
				);
			}
			case "image": {
				const src = safeUrl(token.href);
				if (compact) return token.text;
				return src ? <Image key={key} src={src} alt={token.text || ""} title={token.title || undefined} width={800} height={450} unoptimized /> : token.text;
			}
			default:
				return "text" in token && typeof token.text === "string" ? token.text : token.raw;
		}
	});
}

function BlockTokens({ tokens, keyPrefix = "md" }: { tokens: MarkdownToken[] | undefined; keyPrefix?: string }): React.ReactNode {
	if (!tokens) return null;

	return tokens.map((token, index) => {
		const key = `${keyPrefix}-${index}`;
		switch (token.type) {
			case "heading": {
				const content = <InlineTokens tokens={token.tokens} fallback={token.text} keyPrefix={key} />;
				if (token.depth === 1) return <h1 key={key}>{content}</h1>;
				if (token.depth === 2) return <h2 key={key}>{content}</h2>;
				if (token.depth === 3) return <h3 key={key}>{content}</h3>;
				if (token.depth === 4) return <h4 key={key}>{content}</h4>;
				if (token.depth === 5) return <h5 key={key}>{content}</h5>;
				return <h6 key={key}>{content}</h6>;
			}
			case "paragraph":
				return (
					<p key={key}>
						<InlineTokens tokens={token.tokens} fallback={token.text} keyPrefix={key} />
					</p>
				);
			case "space":
				return null;
			case "hr":
				return <hr key={key} />;
			case "blockquote":
				return (
					<blockquote key={key}>
						<BlockTokens tokens={token.tokens} keyPrefix={key} />
					</blockquote>
				);
			case "list": {
				const ListTag = token.ordered ? "ol" : "ul";
				return (
					<ListTag key={key}>
						{token.items.map((item: Tokens.ListItem, itemIndex: number) => (
							<li key={`${key}-${itemIndex}`}>
								<BlockTokens tokens={item.tokens} keyPrefix={`${key}-${itemIndex}`} />
							</li>
						))}
					</ListTag>
				);
			}
			case "code":
				return (
					<pre key={key}>
						<code>{token.text}</code>
					</pre>
				);
			case "table":
				return (
					<table key={key}>
						<thead>
							<tr>
								{token.header.map((cell: Tokens.TableCell, cellIndex: number) => (
									<th key={`${key}-h-${cellIndex}`}>
										<InlineTokens tokens={cell.tokens} fallback={cell.text} keyPrefix={`${key}-h-${cellIndex}`} />
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{token.rows.map((row: Tokens.TableCell[], rowIndex: number) => (
								<tr key={`${key}-r-${rowIndex}`}>
									{row.map((cell: Tokens.TableCell, cellIndex: number) => (
										<td key={`${key}-r-${rowIndex}-${cellIndex}`}>
											<InlineTokens tokens={cell.tokens} fallback={cell.text} keyPrefix={`${key}-r-${rowIndex}-${cellIndex}`} />
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				);
			case "text":
				// Tight list items hold block-level text tokens whose inline formatting lives in `tokens`.
				return <InlineTokens key={key} tokens={token.tokens} fallback={token.text} keyPrefix={key} />;
			case "html":
				return token.text;
			default:
				return "text" in token && typeof token.text === "string" ? <p key={key}>{token.text}</p> : token.raw;
		}
	});
}

const INLINE_OPTIONS = { gfm: true, breaks: true, pedantic: false } as const;

/**
 * Renders a single-line title (e.g. a form field name) with inline Markdown only:
 * bold, italic, strikethrough, code, links and line breaks. Block syntax such as
 * headings or lists is shown as literal text so titles keep their layout.
 */
export function InlineMarkdown({ content, className }: { content: string; className?: string }) {
	const tokens = useMemo(() => (content ? (marked.Lexer.lexInline(content, INLINE_OPTIONS) as MarkdownToken[]) : []), [content]);

	return (
		<span className={className ? `inline-markdown ${className}` : "inline-markdown"}>
			<InlineTokens tokens={tokens} fallback={content} keyPrefix="imd" compact />
		</span>
	);
}

export default function MarkdownContent({ content, className = "" }: MarkdownContentProps) {
	const tokens = useMemo(() => {
		if (!content) return [];

		marked.setOptions({
			breaks: true, // Convert \n to <br>
			gfm: true, // GitHub Flavored Markdown
			pedantic: false
		});

		return marked.lexer(content);
	}, [content]);

	return (
		<div className={`markdown-content ${className}`}>
			<BlockTokens tokens={tokens} />
		</div>
	);
}
