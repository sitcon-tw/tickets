"use client";

import ProfileDialog from "@/components/ProfileDialog";
import Spinner from "@/components/Spinner";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { getTranslations } from "@/i18n/helpers";
import { Link, useRouter } from "@/i18n/navigation";
import { authAPI } from "@/lib/api/endpoints";
import { getLoginHref } from "@/lib/utils/login-url";
import { REFERRAL_STORED_EVENT } from "@/lib/utils/referral-link";
import { cn } from "@/lib/utils";
import type { PermissionsResponse, Session } from "@sitcontix/types";
import crypto from "crypto";
import { LogOut, Menu, Shield, Ticket, UserRound, X } from "lucide-react";
import { useLocale } from "next-intl";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useReducer, useState, useSyncExternalStore } from "react";
type NavUser = Session["user"] & {
	role?: PermissionsResponse["role"];
	/** Whether the user holds at least one admin permission (covers custom roles) */
	hasAdminPermissions?: boolean;
};

type SessionState = { status: "loading" } | { status: "anonymous" } | { status: "authenticated"; user: NavUser };
type NavUiState = {
	isMobile: boolean;
	isScrolled: boolean;
	isMobileMenuOpen: boolean;
};
type NavUiAction = { type: "setMobile"; isMobile: boolean } | { type: "setScrolled"; isScrolled: boolean } | { type: "setMobileMenuOpen"; isMobileMenuOpen: boolean } | { type: "toggleMobileMenu" };

function navUiReducer(state: NavUiState, action: NavUiAction): NavUiState {
	switch (action.type) {
		case "setMobile":
			return { ...state, isMobile: action.isMobile };
		case "setScrolled":
			return { ...state, isScrolled: action.isScrolled };
		case "setMobileMenuOpen":
			return { ...state, isMobileMenuOpen: action.isMobileMenuOpen };
		case "toggleMobileMenu":
			return { ...state, isMobileMenuOpen: !state.isMobileMenuOpen };
		default:
			return state;
	}
}

function getGravatarUrl(email: string, size = 40): string {
	const hash = crypto.createHash("md5").update(email.trim().toLowerCase()).digest("hex");
	return `https://www.gravatar.com/avatar/${hash}?s=${size}&d=identicon`;
}

function subscribeToReferral(onChange: () => void) {
	window.addEventListener(REFERRAL_STORED_EVENT, onChange);
	return () => window.removeEventListener(REFERRAL_STORED_EVENT, onChange);
}

export default function Nav() {
	const pathname = usePathname();
	// A new function every time, so that it is read again after each render: the browser's URL only changes once the new page is rendered
	const loginHref = useSyncExternalStore(
		subscribeToReferral,
		() => getLoginHref(),
		() => (pathname.includes("/login") ? "/login/" : `/login/?returnUrl=${encodeURIComponent(pathname)}`)
	);
	const router = useRouter();
	const locale = useLocale();

	const [session, setSession] = useState<SessionState>({ status: "loading" });
	const [isLoggingOut, setIsLoggingOut] = useState(false);
	const [isProfileOpen, setIsProfileOpen] = useState(false);
	const [{ isMobile, isScrolled, isMobileMenuOpen }, dispatchNavUi] = useReducer(navUiReducer, {
		// SSR-safe defaults; the real values are read in effects after hydration
		isMobile: false,
		isScrolled: false,
		isMobileMenuOpen: false
	});

	const isAdminPage = pathname.includes("/admin");

	const t = getTranslations(locale, {
		adminPanel: { "zh-Hant": "管理員介面", en: "Admin Panel" },
		myRegistrations: { "zh-Hant": "我的報名", en: "My Registrations" },
		profile: { "zh-Hant": "個人資料", en: "Profile" },
		userMenu: { "zh-Hant": "使用者選單", en: "User menu" },
		logout: { "zh-Hant": "登出", en: "Logout" },
		login: { "zh-Hant": "登入", en: "Login" },
		home: { "zh-Hant": "SITCONTIX 首頁", en: "SITCONTIX Home" },
		userAvatar: { "zh-Hant": "使用者頭像", en: "User avatar" },
		toggleMenu: { "zh-Hant": "切換選單", en: "Toggle menu" },
		closeMenu: { "zh-Hant": "關閉選單", en: "Close menu" }
	});

	async function handleLogout() {
		if (isLoggingOut) return;
		setIsLoggingOut(true);
		try {
			await authAPI.signOut();
			setSession({ status: "anonymous" });
			router.push("/");
		} catch (error) {
			console.error("Logout failed", error);
		} finally {
			setIsLoggingOut(false);
		}
	}

	const hasAdminAccess = useMemo(() => {
		return session.status === "authenticated" && !!session.user.hasAdminPermissions;
	}, [session]);

	const gravatarUrl = useMemo(() => {
		if (session.status === "authenticated" && session.user.email) {
			return getGravatarUrl(session.user.email);
		}
		return null;
	}, [session]);

	useEffect(() => {
		const checkMobile = () => {
			dispatchNavUi({ type: "setMobile", isMobile: window.innerWidth <= 768 });
		};

		checkMobile();
		window.addEventListener("resize", checkMobile);
		return () => window.removeEventListener("resize", checkMobile);
	}, []);

	useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			const target = event.target as HTMLElement;
			if (isMobileMenuOpen && !target.closest(".mobile-menu") && !target.closest(".burger-button")) {
				dispatchNavUi({ type: "setMobileMenuOpen", isMobileMenuOpen: false });
			}
		};

		if (isMobileMenuOpen) {
			document.addEventListener("mousedown", handleClickOutside);
			document.body.style.overflow = "hidden";
		} else {
			document.body.style.overflow = "";
		}

		return () => {
			document.removeEventListener("mousedown", handleClickOutside);
			document.body.style.overflow = "";
		};
	}, [isMobileMenuOpen]);

	useEffect(() => {
		let cancelled = false;

		const checkAuthStatus = async () => {
			try {
				const data = await authAPI.getSession();
				if (!cancelled) {
					if (data && data.user) {
						try {
							const permissionsData = await authAPI.getPermissions();
							if (permissionsData?.data?.role) {
								setSession({
									status: "authenticated",
									user: {
										...data.user,
										role: permissionsData.data.role,
										hasAdminPermissions: permissionsData.data.grantedPermissions.length > 0
									}
								});
							} else {
								setSession({ status: "authenticated", user: data.user });
							}
						} catch (permError) {
							console.error("Failed to fetch permissions:", permError);
							setSession({ status: "authenticated", user: data.user });
						}
					} else {
						setSession({ status: "anonymous" });
					}
				}
			} catch (error) {
				console.error("Auth status check failed", error);
				if (!cancelled) setSession({ status: "anonymous" });
			}
		};

		void checkAuthStatus();

		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		function handleScroll() {
			dispatchNavUi({ type: "setScrolled", isScrolled: window.scrollY > 5 });
		}

		handleScroll();
		window.addEventListener("scroll", handleScroll, { passive: true });

		return () => {
			window.removeEventListener("scroll", handleScroll);
		};
	}, []);

	if (isMobile && isAdminPage) {
		return null;
	}

	return (
		<>
			<nav
				className={`fixed top-0 left-0 z-1000 w-full bg-gray-600 ${isScrolled ? " dark:bg-gray-900/50 backdrop-blur-sm" : "dark:bg-gray-900 sm:dark:bg-transparent"} text-gray-200 dark:text-gray-300 border-b border-gray-700 dark:border-gray-800 transition-colors duration-250`}
			>
				<div className={`flex items-center justify-between w-full mx-auto px-4 py-4 ${isAdminPage ? "px-12" : "max-w-7xl"}`}>
					<Link href="/" aria-label={t.home} className="flex items-center hover:opacity-80 transition-opacity translate-y-[-6%]">
						<Image src={"/assets/SITCONTIX.svg"} width={162} height={32} alt="SITCONTIX" className="hidden sm:block" />
						<Image src={"/assets/SITCON_WHITE.svg"} width={32} height={32} alt="SITCONTIX" className="sm:hidden" />
					</Link>
					{/* Desktop Navigation */}
					<div className="hidden sm:flex items-center space-x-4">
						{session.status === "authenticated" ? (
							<DropdownMenu modal={false}>
								<DropdownMenuTrigger asChild>
									<button type="button" aria-label={t.userMenu} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300" disabled={isLoggingOut}>
										{isLoggingOut ? (
											<Spinner size="sm" />
										) : gravatarUrl ? (
											<Image src={gravatarUrl} alt={t.userAvatar} width={32} height={32} className="w-8 h-8 rounded-full" />
										) : (
											<UserRound size={24} />
										)}
									</button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end" className="z-1100 w-56">
									<DropdownMenuLabel className="flex flex-col">
										<span className="text-sm font-medium truncate">{session.user.name}</span>
										<span className="text-xs text-muted-foreground font-normal truncate">{session.user.email}</span>
									</DropdownMenuLabel>
									<DropdownMenuSeparator />
									{hasAdminAccess && (
										<DropdownMenuItem asChild>
											<Link href="/admin/events">
												<Shield />
												{t.adminPanel}
											</Link>
										</DropdownMenuItem>
									)}
									<DropdownMenuItem asChild>
										<Link href="/my-registration">
											<Ticket />
											{t.myRegistrations}
										</Link>
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setIsProfileOpen(true)}>
										<UserRound />
										{t.profile}
									</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuItem onSelect={handleLogout} disabled={isLoggingOut}>
										<LogOut />
										{t.logout}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						) : session.status === "loading" ? (
							<Spinner size="sm" />
						) : (
							<Link href={loginHref} className="text-sm dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 transition-colors">
								{t.login}
							</Link>
						)}
						<ThemeToggle />
					</div>
					{/* Mobile Burger Menu Button */}
					<div className="flex sm:hidden items-center space-x-2">
						{session.status === "authenticated" ? (
							<button
								type="button"
								onClick={() => dispatchNavUi({ type: "toggleMobileMenu" })}
								className="burger-button p-2 text-gray-200 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 transition-colors"
								aria-label={t.toggleMenu}
								aria-expanded={isMobileMenuOpen}
							>
								{isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
							</button>
						) : (
							<div className="flex items-center space-x-4">
								<Link
									href={loginHref}
									onClick={() => dispatchNavUi({ type: "setMobileMenuOpen", isMobileMenuOpen: false })}
									className="text-sm dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 transition-colors py-2"
								>
									{t.login}
								</Link>
								<ThemeToggle />
							</div>
						)}
					</div>
				</div>
			</nav>

			{/* Mobile Menu Overlay */}
			{isMobileMenuOpen && (
				<button
					type="button"
					className="fixed inset-0 z-200 bg-black/50 sm:hidden cursor-default"
					onClick={() => dispatchNavUi({ type: "setMobileMenuOpen", isMobileMenuOpen: false })}
					aria-label={t.closeMenu}
				/>
			)}

			{/* Mobile Menu */}
			<div
				inert={!isMobileMenuOpen}
				className={cn(
					"mobile-menu fixed top-[73px] right-0 z-300 h-[calc(100dvh-73px)] w-64 bg-gray-600 dark:bg-gray-900 border-l border-gray-700 dark:border-gray-800 transition-transform duration-300 ease-in-out sm:hidden",
					isMobileMenuOpen ? "translate-x-0" : "translate-x-full"
				)}
			>
				<div className="p-8 pb-4 space-y-4 text-gray-300 h-full">
					{session.status === "authenticated" ? (
						<div className="flex flex-col justify-between h-full">
							<div className="flex flex-col space-y-4">
								{gravatarUrl && (
									<div className="flex items-center space-x-3 pb-4 border-b border-gray-700 dark:border-gray-800">
										<Image src={gravatarUrl} alt={t.userAvatar} width={40} height={40} className="w-10 h-10 shrink-0 rounded-full" />
										<div className="flex min-w-0 flex-col">
											<span className="truncate text-sm font-medium text-gray-200 dark:text-gray-300">{session.user.name}</span>
											<span className="truncate text-xs text-gray-400">{session.user.email}</span>
										</div>
									</div>
								)}
								{hasAdminAccess && (
									<Link
										href="/admin/events"
										onClick={() => dispatchNavUi({ type: "setMobileMenuOpen", isMobileMenuOpen: false })}
										className="text-sm dark:text-yellow-200 hover:text-gray-900 dark:hover:text-yellow-100 transition-colors py-2"
									>
										{t.adminPanel}
									</Link>
								)}
								<Link
									href="/my-registration"
									onClick={() => dispatchNavUi({ type: "setMobileMenuOpen", isMobileMenuOpen: false })}
									className="text-sm hover:text-gray-900 dark:hover:text-gray-100 transition-colors py-2"
								>
									{t.myRegistrations}
								</Link>
								<button
									type="button"
									onClick={() => {
										dispatchNavUi({ type: "setMobileMenuOpen", isMobileMenuOpen: false });
										setIsProfileOpen(true);
									}}
									className="text-sm text-left hover:text-gray-900 dark:hover:text-gray-100 transition-colors py-2"
								>
									{t.profile}
								</button>
								<Button
									variant="ghost"
									size="sm"
									onClick={() => {
										dispatchNavUi({ type: "setMobileMenuOpen", isMobileMenuOpen: false });
										void handleLogout();
									}}
									disabled={isLoggingOut}
									className={cn(
										"text-sm dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-transparent transition-colors inline-flex items-center gap-2 justify-start px-0",
										isLoggingOut && "opacity-50 cursor-not-allowed"
									)}
								>
									{isLoggingOut && <Spinner size="sm" />}
									{t.logout}
								</Button>
							</div>
							<ThemeToggle verbose />
						</div>
					) : (
						session.status === "loading" && (
							<div className="flex justify-center py-4">
								<Spinner size="sm" />
							</div>
						)
					)}
				</div>
			</div>

			{session.status === "authenticated" && (
				<ProfileDialog
					open={isProfileOpen}
					onOpenChange={setIsProfileOpen}
					user={session.user}
					onNameUpdated={name => setSession(prev => (prev.status === "authenticated" ? { ...prev, user: { ...prev.user, name } } : prev))}
				/>
			)}
		</>
	);
}
