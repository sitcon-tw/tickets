class MemoryStorage {
	private readonly items = new Map<string, string>();
	getItem = (key: string): string | null => this.items.get(key) ?? null;
	setItem = (key: string, value: string): void => void this.items.set(key, value);
	removeItem = (key: string): void => void this.items.delete(key);
}

/** Stands in for the parts of a browser that the code under test uses. The storage is empty every time. */
export function openBrowser(): void {
	Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
	Object.defineProperty(globalThis, "window", { value: Object.assign(new EventTarget(), { location: new URL("http://localhost/") }), configurable: true });
}

/** Shows a page; `how` is what the browser reports in PerformanceNavigationTiming.type */
export function visit(path: string, how: "navigate" | "reload" | "back_forward" = "navigate"): void {
	Object.defineProperty(window, "location", { value: new URL(path, "http://localhost"), configurable: true });
	Object.defineProperty(performance, "getEntriesByType", { value: () => [{ type: how }], configurable: true });
}
