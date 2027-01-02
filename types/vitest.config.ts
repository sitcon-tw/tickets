import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The frontend has no test runner of its own, so its plain functions are tested here. They import each other with "@/".
export default defineConfig({
	resolve: { alias: { "@": fileURLToPath(new URL("../frontend", import.meta.url)) } }
});
