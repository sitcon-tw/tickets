import { registerHooks } from "node:module";

// Node runs TypeScript by itself, but unlike Next.js it wants the file extension in an import
registerHooks({
	resolve(specifier, context, nextResolve) {
		const isOwnModule = specifier.startsWith(".") && context.parentURL?.endsWith(".ts");
		return nextResolve(isOwnModule && !specifier.endsWith(".ts") ? `${specifier}.ts` : specifier, context);
	}
});
