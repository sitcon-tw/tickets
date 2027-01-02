"use client";

import ReferralCard from "@/components/referral/ReferralCard";
import { Button } from "@/components/ui/button";
import { getTranslations } from "@/i18n/helpers";
import { Link, useRouter } from "@/i18n/navigation";
import { useMyReferral } from "@/lib/hooks/useMyReferral";
import { getLocalizedText } from "@/lib/utils/localization";
import { isSaleOver } from "@/lib/utils/sale-phase";
import { serverNow } from "@/lib/utils/server-clock";
import type { MyReferralStats, PublicEventDetail, PublicReferralRankingData } from "@sitcontix/types";
import { ArrowLeft, ArrowRight, BadgeCheck, CalendarDays, Ticket, Trophy, Users } from "lucide-react";
import { useLocale } from "next-intl";
import { useParams } from "next/navigation";

function getStatusClass(status: string) {
	switch (status) {
		case "confirmed":
			return "active";
		case "pending":
			return "pending";
		case "cancelled":
			return "ended";
		default:
			return "";
	}
}

type ReferralStatusProps = {
	event: PublicEventDetail;
	initialStats: MyReferralStats | null;
	initialRankingData: PublicReferralRankingData | null;
};

export default function ReferralStatus({ event, initialStats, initialRankingData }: ReferralStatusProps) {
	const locale = useLocale();
	const router = useRouter();
	const params = useParams();
	const eventSlug = params.event as string;

	const stats = initialStats;
	const rankingData = initialRankingData;
	const error = !stats || !rankingData;
	// An older backend can't give the code here, so the page stays as it was
	const showReferral = event.salePhase !== undefined;
	const { referral, retry } = useMyReferral(showReferral && !error ? event : null);
	// Only people with a ticket have a completion page to go back to
	const backHref = stats?.hasTicket ? `/${eventSlug}/success` : `/${eventSlug}`;

	const t = getTranslations(locale, {
		title: {
			"zh-Hant": "推薦狀態",
			en: "Referral Status"
		},
		loading: {
			"zh-Hant": "載入中...",
			en: "Loading..."
		},
		totalReferrals: {
			"zh-Hant": "總推薦數",
			en: "Total Referrals"
		},
		successfulReferrals: {
			"zh-Hant": "成功推薦數",
			en: "Successful Referrals"
		},
		referralList: {
			"zh-Hant": "推薦清單",
			en: "Referral List"
		},
		email: {
			"zh-Hant": "電子郵件",
			en: "Email"
		},
		status: {
			"zh-Hant": "狀態",
			en: "Status"
		},
		ticketName: {
			"zh-Hant": "票券名稱",
			en: "Ticket Name"
		},
		registeredAt: {
			"zh-Hant": "註冊時間",
			en: "Registered At"
		},
		confirmed: {
			"zh-Hant": "已確認",
			en: "Confirmed"
		},
		pending: {
			"zh-Hant": "待確認",
			en: "Pending"
		},
		cancelled: {
			"zh-Hant": "已取消",
			en: "Cancelled"
		},
		noReferrals: {
			"zh-Hant": "尚無推薦記錄",
			en: "No referrals yet"
		},
		howItCounts: {
			"zh-Hant": "朋友用你的推薦碼完成索票，才算一次成功推薦，只註冊不算；朋友取消報名時會扣除。",
			en: "A referral counts once your friend has claimed a ticket with your code. Signing up alone doesn't count, and it is taken off again if they cancel."
		},
		noTicket: {
			"zh-Hant": "你還沒有取得門票，所以還不會列入排行榜、抽獎和人氣王。完成索票後，目前累積的次數會一併計入。",
			en: "You don't have a ticket yet, so you aren't included in the leaderboard, the prize draw or the top referrer award. Once you have claimed one, the referrals you already have will count."
		},
		noTicketSaleOver: {
			"zh-Hant": "你沒有取得門票，所以不會列入排行榜、抽獎和人氣王。",
			en: "You don't have a ticket, so you aren't included in the leaderboard, the prize draw or the top referrer award."
		},
		backToSuccess: {
			"zh-Hant": "返回成功頁面",
			en: "Back to Success"
		},
		backToEvent: {
			"zh-Hant": "返回活動頁面",
			en: "Back to event"
		},
		loadFailed: {
			"zh-Hant": "載入失敗",
			en: "Load failed"
		},
		yourRank: {
			"zh-Hant": "你的排名",
			en: "Your Rank"
		},
		notRanked: {
			"zh-Hant": "尚未上榜",
			en: "Not ranked yet"
		},
		viewLeaderboard: {
			"zh-Hant": "查看排行榜",
			en: "View Leaderboard"
		}
	});

	const getStatusText = (status: string) => {
		switch (status) {
			case "confirmed":
				return t.confirmed;
			case "pending":
				return t.pending;
			case "cancelled":
				return t.cancelled;
			default:
				return status;
		}
	};

	if (error) {
		return (
			<>
				<div className="flex items-center justify-center h-screen">
					<div className="text-center">
						<h1 className="text-2xl font-bold mb-4">{t.loadFailed}</h1>
						<Button onClick={() => router.push(backHref)}>{stats?.hasTicket ? t.backToSuccess : t.backToEvent}</Button>
					</div>
				</div>
			</>
		);
	}

	const total = stats?.totalReferrals ?? 0;
	const successful = stats?.successfulReferrals ?? 0;
	const successRate = total > 0 ? Math.round((successful / total) * 100) : 0;
	const rank = rankingData?.currentUserRank;
	const referralList = stats?.referralList ?? [];

	return (
		<main className="mx-auto mt-24 w-full max-w-4xl px-4 pb-16 md:mt-32">
			<Link href={backHref} className="mb-4 inline-flex items-center gap-1.5 text-sm text-gray-500 transition-colors hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100">
				<ArrowLeft size={16} />
				{stats.hasTicket ? t.backToSuccess : t.backToEvent}
			</Link>
			<h1 className="mb-4 text-3xl font-bold md:text-4xl">{t.title}</h1>
			<div className="mb-8 space-y-2 text-gray-700 dark:text-gray-300">
				<p>{t.howItCounts}</p>
				{!stats.hasTicket && <p className="font-medium text-amber-800 dark:text-amber-300">{isSaleOver(event, serverNow()) ? t.noTicketSaleOver : t.noTicket}</p>}
			</div>

			{/* Summary ticket: stats on the left, leaderboard entry as the tear-off stub */}
			<div className="ticket ticket-static mb-10 w-full">
				<div className="ticket-body">
					<div className="ticket-main p-6!">
						<div className="grid gap-x-6 gap-y-3 min-[360px]:grid-cols-2">
							<div>
								<div className="mb-1 flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400">
									<Users size={14} />
									{t.totalReferrals}
								</div>
								<div className="text-4xl font-bold tabular-nums">{total}</div>
							</div>
							<div>
								<div className="mb-1 flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400">
									<BadgeCheck size={14} />
									{t.successfulReferrals}
								</div>
								<div className="text-4xl font-bold text-green-600 tabular-nums dark:text-green-400">{successful}</div>
							</div>
						</div>
						<div className="h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" role="progressbar" aria-valuenow={successRate} aria-valuemin={0} aria-valuemax={100}>
							<div className="h-full rounded-full bg-green-500 transition-all duration-500" style={{ width: `${successRate}%` }} />
						</div>
					</div>
					<Link
						href={`/${eventSlug}/referral-ranking`}
						aria-label={t.viewLeaderboard}
						className="ticket-stub text-yellow-700 transition-colors hover:bg-yellow-50 dark:text-yellow-400 dark:hover:bg-yellow-900/20"
					>
						<Trophy size={28} strokeWidth={1.5} />
						<span className="text-xs">{t.yourRank}</span>
						<span className="text-xl leading-tight font-bold">{rank !== null && rank !== undefined ? `#${rank}` : "—"}</span>
						{(rank === null || rank === undefined) && <span className="text-xs">{t.notRanked}</span>}
						<span className="mt-1 flex items-center gap-0.5 text-xs font-medium">
							{t.viewLeaderboard}
							<ArrowRight size={12} />
						</span>
					</Link>
				</div>
			</div>

			{showReferral && <ReferralCard className="mb-10" eventSlug={eventSlug} referral={referral} onRetry={retry} saleOver={isSaleOver(event, serverNow())} />}

			{/* Referral list */}
			<section>
				<h2 className="mb-4 text-xl font-bold">
					{t.referralList}
					<span className="ml-2 text-base font-normal text-gray-500 dark:text-gray-400">({referralList.length})</span>
				</h2>

				{referralList.length === 0 ? (
					<div className="rounded-lg border-2 border-dashed border-gray-300 px-6 py-12 text-center text-gray-500 dark:border-gray-600 dark:text-gray-400">
						<Users className="mx-auto mb-3 opacity-50" size={32} strokeWidth={1.5} />
						{t.noReferrals}
					</div>
				) : (
					<ul className="divide-y divide-gray-200 overflow-hidden rounded-lg border-2 border-gray-200 dark:divide-gray-700 dark:border-gray-700">
						{referralList.map(referral => (
							<li key={referral.id} className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/60">
								<div
									className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gray-100 text-sm font-semibold text-gray-600 uppercase dark:bg-gray-700 dark:text-gray-300"
									aria-hidden
								>
									{referral.email.charAt(0)}
								</div>
								<div className="min-w-0 flex-1">
									<div className="truncate font-medium">{referral.email}</div>
									<div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-gray-500 dark:text-gray-400">
										<span className="inline-flex items-center gap-1">
											<Ticket size={13} />
											{getLocalizedText(referral.ticketName, locale)}
										</span>
										<span className="inline-flex items-center gap-1">
											<CalendarDays size={13} />
											{new Date(referral.registeredAt).toLocaleDateString(locale, { timeZone: "Asia/Taipei" })}
										</span>
									</div>
								</div>
								<span className={`status-badge shrink-0 ${getStatusClass(referral.status)}`}>{getStatusText(referral.status)}</span>
							</li>
						))}
					</ul>
				)}
			</section>
		</main>
	);
}
