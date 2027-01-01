import { registerHooks } from "node:module";

const root = new URL("../", import.meta.url).href;

// Node runs TypeScript by itself, but unlike Next.js it wants the file extension in an import and doesn't know "@/"
registerHooks({
	resolve(specifier, context, nextResolve) {
		const parent = context.parentURL ?? "";
		const isOwnModule = /^(@\/|\.)/.test(specifier) && parent.startsWith(root) && !parent.includes("/node_modules/") && /\.ts(\?|$)/.test(parent);
		if (!isOwnModule) return nextResolve(specifier, context);

		const url = specifier.startsWith("@/") ? new URL(specifier.slice(2), root) : new URL(specifier, parent);
		if (!url.pathname.endsWith(".ts")) url.pathname += ".ts";
		return nextResolve(url.href, context);
	}
});
