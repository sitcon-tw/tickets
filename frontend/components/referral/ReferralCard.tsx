"use client";

import Spinner from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { getTranslations } from "@/i18n/helpers";
import { Link } from "@/i18n/navigation";
import type { MyReferralState } from "@/lib/hooks/useMyReferral";
import { cn } from "@/lib/utils";
import { buildReferralUrl } from "@/lib/utils/referral-link";
import { ArrowRight, Check, Copy, TriangleAlert } from "lucide-react";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState } from "react";

const COPIED_FEEDBACK_MS = 2000;

type CopyFieldProps = {
	label: string;
	value: string;
	copyLabel: string;
	copiedLabel: string;
	failedMessage: string;
	className?: string;
};

/** A value with a button that copies it. Where the browser doesn't allow that, the value is selected so that it can be copied by hand. */
function CopyField({ label, value, copyLabel, copiedLabel, failedMessage, className }: CopyFieldProps) {
	const valueRef = useRef<HTMLParagraphElement>(null);
	const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");

	useEffect(() => {
		if (result !== "copied") return;
		const timer = setTimeout(() => setResult("idle"), COPIED_FEEDBACK_MS);
		return () => clearTimeout(timer);
	}, [result]);

	async function copy() {
		try {
			await navigator.clipboard.writeText(value);
			setResult("copied");
		} catch {
			if (valueRef.current) window.getSelection()?.selectAllChildren(valueRef.current);
			setResult("failed");
		}
	}

	return (
		<div>
			<p className="text-sm text-gray-600 dark:text-gray-400">{label}</p>
			<div className="mt-1 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
				<p ref={valueRef} className={cn("min-w-0 font-mono break-all select-all", className)}>
					{value}
				</p>
				<Button type="button" size="sm" onClick={copy}>
					{result === "copied" ? <Check className="text-green-600 dark:text-green-400" /> : <Copy />}
					{result === "copied" ? copiedLabel : copyLabel}
				</Button>
			</div>
			<p role="status" className={result === "failed" ? "mt-1 text-sm text-destructive" : "sr-only"}>
				{result === "copied" && copiedLabel}
				{result === "failed" && failedMessage}
			</p>
		</div>
	);
}

type ReferralCardProps = {
	eventSlug: string;
	referral: MyReferralState;
	onRetry: () => void;
	/** Nobody can get a ticket any more */
	saleOver?: boolean;
	/** Link to the referral status page; leave it out where the page already has one */
	showStatusLink?: boolean;
	className?: string;
};

/** The signed-in user's own referral code and link. Every place that shows them uses this, so the reminder about tickets is never missing. */
export default function ReferralCard({ eventSlug, referral, onRetry, saleOver = false, showStatusLink = false, className }: ReferralCardProps) {
	const locale = useLocale();
	const t = getTranslations(locale, {
		code: { "zh-Hant": "你的推薦碼", en: "Your referral code" },
		copyCode: { "zh-Hant": "複製推薦碼", en: "Copy code" },
		codeCopied: { "zh-Hant": "已複製推薦碼", en: "Code copied" },
		link: { "zh-Hant": "你的推薦連結", en: "Your referral link" },
		copyLink: { "zh-Hant": "複製推薦連結", en: "Copy link" },
		linkCopied: { "zh-Hant": "已複製推薦連結", en: "Link copied" },
		copyFailed: { "zh-Hant": "瀏覽器不允許自動複製，已選取文字，請手動複製。", en: "Your browser doesn't allow copying here. The text is selected, please copy it yourself." },
		shareReminder: {
			"zh-Hant": "分享時請提醒朋友：註冊不等於取得門票，開放索票後仍須完成索票。",
			en: "Please remind your friends: signing up does not get them a ticket. They still have to claim one once tickets are available."
		},
		reminder: {
			"zh-Hant": "註冊不等於取得門票，開放索票後仍須完成索票。",
			en: "Signing up does not get you a ticket. You still have to claim one once tickets are available."
		},
		ownTicket: {
			"zh-Hant": "你自己也要完成索票，才能參加抽獎和人氣王。",
			en: "You need a ticket of your own to take part in the prize draw and the top referrer award."
		},
		reminderSaleOver: {
			"zh-Hant": "註冊不等於取得門票，必須在開放索票期間完成索票。",
			en: "Signing up does not get you a ticket. Tickets had to be claimed while they were available."
		},
		noTicketSaleOver: {
			"zh-Hant": "你沒有取得門票，所以不會列入抽獎和人氣王。",
			en: "You don't have a ticket, so you won't be included in the prize draw and the top referrer award."
		},
		loading: { "zh-Hant": "正在準備你的推薦碼…", en: "Getting your referral code…" },
		viewStatus: { "zh-Hant": "查看推薦狀態", en: "View referral status" },
		unavailable: { "zh-Hant": "還沒開始提供推薦碼，請晚點再回來看看。", en: "Referral codes aren't available yet. Please check back later." },
		disabled: { "zh-Hant": "你的推薦碼已停用。", en: "Your referral code has been disabled." },
		failed: { "zh-Hant": "推薦碼載入失敗，不影響索票。", en: "Your referral code couldn't be loaded. You can still claim a ticket." },
		retry: { "zh-Hant": "重新載入", en: "Try again" }
	});

	let reminders: string[] = [];
	if (referral.status === "ready") {
		if (saleOver) reminders = referral.hasTicket ? [t.reminderSaleOver] : [t.reminderSaleOver, t.noTicketSaleOver];
		else reminders = referral.hasTicket ? [t.shareReminder] : [t.reminder, t.ownTicket];
	}

	return (
		<section aria-label={t.code} aria-busy={referral.status === "loading"} className={cn("space-y-4 rounded-lg border border-gray-300 bg-background p-4 text-left dark:border-gray-600", className)}>
			{referral.status === "loading" && (
				<div className="flex items-center justify-center gap-3 py-6 text-sm">
					<Spinner />
					{t.loading}
				</div>
			)}

			{referral.status === "ready" && (
				<>
					<CopyField label={t.code} value={referral.code} copyLabel={t.copyCode} copiedLabel={t.codeCopied} failedMessage={t.copyFailed} className="text-2xl font-bold tracking-wider" />
					<CopyField
						label={t.link}
						value={buildReferralUrl(window.location.origin, locale, eventSlug, referral.code)}
						copyLabel={t.copyLink}
						copiedLabel={t.linkCopied}
						failedMessage={t.copyFailed}
						className="text-sm"
					/>
					<div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
						<TriangleAlert size={16} className="mt-0.5 shrink-0" />
						<div className="space-y-1">
							{reminders.map(reminder => (
								<p key={reminder}>{reminder}</p>
							))}
						</div>
					</div>
				</>
			)}

			{referral.status === "unavailable" && <p className="text-sm">{t.unavailable}</p>}
			{referral.status === "disabled" && <p className="text-sm">{t.disabled}</p>}
			{referral.status === "failed" && (
				<div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm">
					<p>{t.failed}</p>
					<Button type="button" size="sm" onClick={onRetry}>
						{t.retry}
					</Button>
				</div>
			)}

			{showStatusLink && referral.status === "ready" && (
				<Link href={`/${eventSlug}/referral-status`} className="inline-flex items-center gap-1 py-1 text-sm font-medium underline underline-offset-4">
					{t.viewStatus}
					<ArrowRight size={14} />
				</Link>
			)}
		</section>
	);
}
