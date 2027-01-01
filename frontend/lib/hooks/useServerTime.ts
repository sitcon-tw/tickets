"use client";

import { nextMoment } from "@/lib/utils/sale-phase";
import { serverNow } from "@/lib/utils/server-clock";
import { useEffect, useReducer } from "react";

/** Browsers can't wait longer than about 24 days, and a timer runs late after the device has been asleep */
const MAX_WAIT_MS = 60 * 60 * 1000;

/** The server's current time. Renders again whenever one of `moments` is reached, without asking the server. */
export function useServerTime(moments: (Date | null | undefined)[]): Date {
	const [, renderAgain] = useReducer((count: number) => count + 1, 0);
	const now = serverNow();
	const next = nextMoment(moments, now)?.getTime() ?? null;

	useEffect(() => {
		if (next === null) return;
		let timer: ReturnType<typeof setTimeout>;

		function wait() {
			clearTimeout(timer);
			const remaining = next! - serverNow().getTime();
			if (remaining <= 0) renderAgain();
			else timer = setTimeout(wait, Math.min(remaining, MAX_WAIT_MS));
		}
		wait();

		document.addEventListener("visibilitychange", wait);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", wait);
		};
	}, [next]);

	return now;
}
