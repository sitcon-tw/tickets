"use client";

import type { EventThemeId } from "@sitcontix/types";
import dynamic from "next/dynamic";
import type { ComponentType } from "react";

/**
 * Optional animated backdrop per theme. Each is code-split and client-only, so events using another theme (or none)
 * never download it.
 */
const backdrops: Partial<Record<EventThemeId, ComponentType>> = {
	"sitcon-2027": dynamic(() => import("./sitcon-2027/Backdrop"), { ssr: false })
};

export function ThemeBackdrop({ themeId }: { themeId: EventThemeId }) {
	const Backdrop = backdrops[themeId];
	return Backdrop ? <Backdrop /> : null;
}
