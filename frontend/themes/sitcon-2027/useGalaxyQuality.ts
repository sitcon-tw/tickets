"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/*
 * Quality settings for the Galaxy starfield, a full-screen fragment shader whose cost grows with pixels × layers ×
 * frames. The stars drift slowly and have soft glows, so a lower resolution and frame rate look nearly the same and cost
 * far less.
 * - dpr: canvas pixels per CSS pixel (the browser upscales the canvas). Native would be 2–3 on phones.
 * - layers: depth layers of stars; each one is another 9 star lookups per pixel.
 * - maxFps: the drift is slow enough that 30 (or 24) frames per second reads as smooth.
 * - still: render one frame and stop animating.
 */
export type GalaxyQuality = { dpr: number; layers: number; maxFps: number; still?: boolean };

/** Each list starts at the default and steps down while the device keeps dropping frames */
const TIERS: Record<"desktop" | "mobile", GalaxyQuality[]> = {
	desktop: [
		{ dpr: 1, layers: 4, maxFps: 30 },
		{ dpr: 0.75, layers: 4, maxFps: 30 },
		{ dpr: 0.5, layers: 3, maxFps: 24 },
		{ dpr: 0.5, layers: 3, maxFps: 24, still: true }
	],
	// Phones and tablets: small or touch screens, usually with weaker GPUs and a battery to save
	mobile: [
		{ dpr: 0.75, layers: 3, maxFps: 24 },
		{ dpr: 0.5, layers: 3, maxFps: 24 },
		{ dpr: 0.5, layers: 2, maxFps: 20 },
		{ dpr: 0.5, layers: 2, maxFps: 20, still: true }
	]
};

const MOBILE_QUERY = "(max-width: 640px), (pointer: coarse)";

function subscribeMobile(onChange: () => void) {
	const query = window.matchMedia(MOBILE_QUERY);
	query.addEventListener("change", onChange);
	return () => query.removeEventListener("change", onChange);
}

const isMobile = () => window.matchMedia(MOBILE_QUERY).matches;

/**
 * Below this many animation frames per second the page is dropping frames, so step the quality down. Set with headroom
 * under 60 so a device that only just keeps up while idle still has room to scroll. A browser that caps animation frames
 * at 30 (such as iOS Low Power Mode) ends on the still frame, which also saves battery.
 */
const MIN_PAGE_FPS = 50;
/** Length of each measurement, and the time to let the page settle before one (after mounting or a step) */
const WINDOW_MS = 1500;
const SETTLE_MS = 1000;
/** Stop measuring after this many good windows in a row */
const GOOD_WINDOWS_TO_STOP = 3;

/**
 * Picks the starfield quality for this device: a starting tier by screen type, then a short frame-rate check that steps
 * down a tier whenever the page renders fewer than MIN_PAGE_FPS frames per second, down to a still frame. It stops
 * checking once the page holds a steady frame rate, so a later busy moment (such as filling in a form) does not lower it.
 */
export function useGalaxyQuality(): GalaxyQuality {
	// Client-only (the backdrop is loaded with ssr: false), so the server snapshot is never used for markup
	const tiers = TIERS[useSyncExternalStore(subscribeMobile, isMobile, () => false) ? "mobile" : "desktop"];
	const [step, setStep] = useState(0);
	const tier = tiers[Math.min(step, tiers.length - 1)];
	const done = step >= tiers.length - 1;

	useEffect(() => {
		if (done) return undefined;
		let raf = 0;
		let frames = 0;
		let windowStart = 0;
		let good = 0;
		const begin = () => {
			frames = 0;
			windowStart = performance.now() + SETTLE_MS;
		};
		const tick = (now: number) => {
			raf = requestAnimationFrame(tick);
			if (now < windowStart) return;
			frames++;
			const elapsed = now - windowStart;
			if (elapsed < WINDOW_MS) return;
			if ((frames * 1000) / elapsed < MIN_PAGE_FPS) {
				cancelAnimationFrame(raf);
				setStep(s => s + 1);
				return;
			}
			if (++good >= GOOD_WINDOWS_TO_STOP) {
				cancelAnimationFrame(raf);
				return;
			}
			begin();
		};
		// A hidden tab pauses animation frames; start the window over rather than count the gap as jank
		const onVisibility = () => begin();
		begin();
		raf = requestAnimationFrame(tick);
		document.addEventListener("visibilitychange", onVisibility);
		return () => {
			cancelAnimationFrame(raf);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, [step, done, tiers]);

	return tier;
}

/** How long after the last scroll event the page counts as still scrolling */
const SCROLL_IDLE_MS = 200;

/**
 * True while the page is scrolling. The backdrop is fixed, so pausing the starfield then is barely visible, and it
 * leaves the GPU to the scroll itself. Updates state only when scrolling starts and stops, not on every scroll event.
 */
export function useIsScrolling(): boolean {
	const [scrolling, setScrolling] = useState(false);

	useEffect(() => {
		let timer = 0;
		let active = false;
		const onScroll = () => {
			if (!active) {
				active = true;
				setScrolling(true);
			}
			window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				active = false;
				setScrolling(false);
			}, SCROLL_IDLE_MS);
		};
		window.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			window.removeEventListener("scroll", onScroll);
			window.clearTimeout(timer);
		};
	}, []);

	return scrolling;
}
