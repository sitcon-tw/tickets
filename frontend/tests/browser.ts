class MemoryStorage {
	private readonly items = new Map<string, string>();
	get length(): number {
		return this.items.size;
	}
	key = (index: number): string | null => [...this.items.keys()][index] ?? null;
	getItem = (key: string): string | null => this.items.get(key) ?? null;
	setItem = (key: string, value: string): void => void this.items.set(key, value);
	removeItem = (key: string): void => void this.items.delete(key);
}

/** Like `window.location`: setting `href` goes to another page */
class FakeLocation {
	private url: URL;
	constructor(path: string) {
		this.url = new URL(path, "http://localhost");
	}
	get pathname(): string {
		return this.url.pathname;
	}
	get search(): string {
		return this.url.search;
	}
	get href(): string {
		return this.url.href;
	}
	set href(href: string) {
		this.url = new URL(href, this.url);
	}
}

/** Stands in for the parts of a browser that the code under test uses. The storage is empty every time. */
export function openBrowser(): void {
	Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
	Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
	openTab();
	visit("/");
}

/** Every tab has its own session storage */
export function openTab(): void {
	Object.defineProperty(globalThis, "sessionStorage", { value: new MemoryStorage(), configurable: true });
}

/** Shows a page; `how` is what the browser reports in PerformanceNavigationTiming.type */
export function visit(path: string, how: "navigate" | "reload" | "back_forward" = "navigate"): void {
	Object.defineProperty(window, "location", { value: new FakeLocation(path), configurable: true });
	Object.defineProperty(performance, "getEntriesByType", { value: () => [{ type: how }], configurable: true });
}
