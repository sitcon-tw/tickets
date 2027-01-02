"use client";

import { FormField } from "@/components/form/FormField";
import Checkbox from "@/components/input/Checkbox";
import Text from "@/components/input/Text";
import Spinner from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { useAlert } from "@/contexts/AlertContext";
import { getTranslations } from "@/i18n/helpers";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { eventsAPI, referralsAPI, registrationsAPI, smsVerificationAPI, ticketsAPI } from "@/lib/api/endpoints";
import { loadFormReferralCode } from "@/lib/api/referral-source";
import { isHttpStatus } from "@/lib/types/client";
import type { FormDataType } from "@/lib/types/data";
import { focusFormField, getFormErrorMessages, getFormErrorsFromApiError, normalizeTicketFormFields, toFormData } from "@/lib/utils/formFields";
import { getLocalizedText } from "@/lib/utils/localization";
import { claimStoredReferral, clearStoredReferral, readStoredReferral, rememberReferralLink, resolveFormReferralCode, storeTypedReferralCode } from "@/lib/utils/referral-link";
import { isTicketExpired, isTicketNotYetAvailable } from "@/lib/utils/sale-phase";
import { serverNow } from "@/lib/utils/server-clock";
import { legacyTicketSelectionStorageKey, readStoredTicketSelection, ticketSelectionStorageKey } from "@/lib/utils/ticketSelection";
import { getVisibleFieldIds, LocalizedText, pruneFormData, TicketFormField, validateFormData } from "@sitcontix/types";
import { ChevronLeft } from "lucide-react";
import { useLocale } from "next-intl";
import { useParams } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { z } from "zod/v4";

const AutosaveSchema = z.object({
	formData: z.unknown().optional(),
	savedAt: z.number().optional().catch(undefined)
});

/** The autosaved draft, or null when it is not valid JSON of the expected shape. */
function parseAutosave(raw: string): z.infer<typeof AutosaveSchema> | null {
	try {
		const parsed = AutosaveSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

const TERMS_FIELD_ID = "agreeToTerms";
const REFERRAL_FIELD_ID = "referralCode";
const VISIBILITY_REFRESH_MS = 30_000;

function formatHoldRemaining(ms: number) {
	const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
	return `${Math.floor(totalSeconds / 60)}:${(totalSeconds % 60).toString().padStart(2, "0")}`;
}

type AutosavedFormState = {
	formData: FormDataType;
	referralCode: string;
	agreeToTerms: boolean;
};

type AutosavedFormAction =
	| { type: "setField"; name: string; value: FormDataType[string] }
	| { type: "setReferralCode"; referralCode: string }
	| { type: "setAgreeToTerms"; agreeToTerms: boolean }
	| { type: "restore"; formData: FormDataType };

function autosavedFormReducer(state: AutosavedFormState, action: AutosavedFormAction): AutosavedFormState {
	switch (action.type) {
		case "setField":
			return { ...state, formData: { ...state.formData, [action.name]: action.value } };
		case "setReferralCode":
			return { ...state, referralCode: action.referralCode };
		case "setAgreeToTerms":
			return { ...state, agreeToTerms: action.agreeToTerms };
		case "restore":
			// Consent is never restored, and the referral code is kept per event instead of with the answers (see referral-link.ts).
			return { ...state, formData: action.formData };
		default:
			return state;
	}
}

type PageError = { kind: "message"; message: string } | { kind: "failed"; message: string } | { kind: "verification" };

type FormPageState = {
	loading: boolean;
	error: PageError | null;
	formFields: TicketFormField[];
	ticketId: string | null;
	ticketName: LocalizedText | null;
	isSubmitting: boolean;
};

type FormPageAction =
	| { type: "ticketLoaded"; ticketId: string }
	| { type: "formLoaded"; formFields: TicketFormField[]; ticketName: LocalizedText }
	| { type: "loadFailed"; message: string }
	| { type: "unavailable"; message: string }
	| { type: "verificationRequired" }
	| { type: "submitStarted" }
	| { type: "submitFailed" };

function formPageReducer(state: FormPageState, action: FormPageAction): FormPageState {
	switch (action.type) {
		case "ticketLoaded":
			return { ...state, ticketId: action.ticketId };
		case "formLoaded":
			return { ...state, loading: false, error: null, formFields: action.formFields, ticketName: action.ticketName };
		case "loadFailed":
			return { ...state, loading: false, error: { kind: "failed", message: action.message } };
		case "unavailable":
			return { ...state, loading: false, error: { kind: "message", message: action.message } };
		case "verificationRequired":
			return { ...state, loading: false, error: { kind: "verification" } };
		case "submitStarted":
			return { ...state, isSubmitting: true };
		case "submitFailed":
			return { ...state, isSubmitting: false };
		default:
			return state;
	}
}

const formPageTranslations = {
	noTicketAlert: {
		"zh-Hant": "未指定票種，請重新選擇",
		en: "No ticket specified, please select again"
	},
	incompleteFormAlert: {
		"zh-Hant": "表單資料不完整，請重新選擇票種",
		en: "Form data incomplete, please select ticket again"
	},
	registrationFailedAlert: {
		"zh-Hant": "報名失敗：",
		en: "Registration failed: "
	},
	pleaseSelect: {
		"zh-Hant": "請選擇...",
		en: "Please select..."
	},
	seatHeld: {
		"zh-Hant": "座位已為你保留，請於時限內完成報名",
		en: "Your seat is held. Complete your registration before the timer runs out"
	},
	holdExpired: {
		"zh-Hant": "保留時間已過，座位已釋出，請重新選擇票種",
		en: "Your seat hold expired and the seat was released. Please select a ticket again"
	},
	reselectTicket: {
		"zh-Hant": "重新選擇票種",
		en: "Reselect Ticket"
	},
	fillForm: {
		"zh-Hant": "填寫報名資訊",
		en: "Fill Registration Form"
	},
	ticketLabel: {
		"zh-Hant": "票種",
		en: "Ticket"
	},
	loadingForm: {
		"zh-Hant": "載入表單中...",
		en: "Loading form..."
	},
	loadFormFailed: {
		"zh-Hant": "載入表單失敗：",
		en: "Failed to load form: "
	},
	eventNotFound: {
		"zh-Hant": "找不到此活動",
		en: "Event not found"
	},
	referralCode: {
		"zh-Hant": "推薦碼",
		en: "Referral Code"
	},
	referralCodeOptional: {
		"zh-Hant": "推薦碼（選填）",
		en: "Referral Code (Optional)"
	},
	referredBy: {
		"zh-Hant": "推薦人：",
		en: "Referred by: "
	},
	referralCodeLoadFailed: {
		"zh-Hant": "推薦碼載入失敗，不影響索票。",
		en: "Your referral code couldn't be loaded. You can still claim a ticket."
	},
	reload: {
		"zh-Hant": "重新載入",
		en: "Try again"
	},
	referralCodeInvalid: {
		"zh-Hant": "推薦碼無效，請修改或清空",
		en: "This referral code is invalid. Please correct it or leave it blank"
	},
	referralCodeOwn: {
		"zh-Hant": "不能使用自己的推薦碼，請修改或清空",
		en: "You can't use your own referral code. Please change it or leave it blank"
	},
	submitRegistration: {
		"zh-Hant": "提交報名",
		en: "Submit Registration"
	},
	agreeToTermsPrefix: {
		"zh-Hant": "我已閱讀並同意",
		en: "I have read and agree to the "
	},
	termsLinkText: {
		"zh-Hant": "服務條款與隱私政策",
		en: "Terms and Privacy Policy"
	},
	termsRequired: {
		"zh-Hant": "請先同意服務條款與隱私政策",
		en: "Please agree to the Terms and Privacy Policy"
	},
	checkFields: {
		"zh-Hant": "請檢查標示的欄位後再提交",
		en: "Please check the highlighted fields and submit again"
	},
	formChanged: {
		"zh-Hant": "表單內容已更新，請重新檢查後再提交",
		en: "The form has changed, please review it and submit again"
	},
	ticketSaleEnded: {
		"zh-Hant": "此票種報名時間已結束",
		en: "This ticket's registration period has ended"
	},
	ticketNotYetAvailable: {
		"zh-Hant": "此票種尚未開放報名",
		en: "Registration for this ticket has not opened yet"
	},
	ticketSoldOut: {
		"zh-Hant": "此票種已售完",
		en: "This ticket is sold out"
	},
	phoneVerificationRequired: {
		"zh-Hant": "此票種需要先驗證手機號碼才能報名",
		en: "This ticket requires a verified phone number before you can register"
	},
	verifyPhone: {
		"zh-Hant": "前往驗證手機號碼",
		en: "Verify phone number"
	},
	autosaveRestored: {
		"zh-Hant": "已自動恢復您之前填寫的表單資料",
		en: "Your previously entered form data has been restored"
	},
	unknownError: {
		"zh-Hant": "發生未知的錯誤",
		en: "An unknown error occurred"
	},
	loadTicketFailed: {
		"zh-Hant": "無法載入票種資訊",
		en: "Failed to load ticket information"
	},
	loadFormFieldsFailed: {
		"zh-Hant": "無法載入表單欄位",
		en: "Failed to load form fields"
	}
};

type RegistrationFormViewProps = {
	t: Record<string, string>;
	loading: boolean;
	error: PageError | null;
	eventPath: string;
	verifyHref: string;
	ticketName: string;
	visibleFields: TicketFormField[];
	formData: FormDataType;
	fieldErrors: Record<string, string>;
	termsError: string | undefined;
	referralCode: string;
	referrerName: string | null;
	referralError: string | undefined;
	isReferralLoadFailed: boolean;
	agreeToTerms: boolean;
	isSubmitting: boolean;
	holdRemaining: string | null;
	onBack: () => void;
	onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
	onValueChange: (fieldId: string, value: string | boolean | string[]) => void;
	onAgreeChange: (agree: boolean) => void;
	onReferralCodeChange: (referralCode: string) => void;
	onReferralReload: () => void;
};

function RegistrationFormView({
	t,
	loading,
	error,
	eventPath,
	verifyHref,
	ticketName,
	visibleFields,
	formData,
	fieldErrors,
	termsError,
	referralCode,
	referrerName,
	referralError,
	isReferralLoadFailed,
	agreeToTerms,
	isSubmitting,
	holdRemaining,
	onBack,
	onSubmit,
	onValueChange,
	onAgreeChange,
	onReferralCodeChange,
	onReferralReload
}: RegistrationFormViewProps) {
	return (
		<main className="mt-24 px-4 pb-16 md:mt-32">
			<section className="mx-auto max-w-3xl rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-900 sm:p-10 md:p-16">
				<Button variant="secondary" onClick={onBack}>
					<ChevronLeft />
					<p>{t.reselectTicket}</p>
				</Button>
				<h1 className="mt-8 mb-2 text-3xl md:text-4xl">{t.fillForm}</h1>
				{ticketName && (
					<p className="mb-8 text-sm text-gray-600 dark:text-gray-400">
						{t.ticketLabel}: {ticketName}
					</p>
				)}

				{holdRemaining && !loading && !error && (
					<div className="mb-6 flex items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
						<span>{t.seatHeld}</span>
						<span className="font-mono text-lg font-bold tabular-nums" role="timer" aria-live="off">
							{holdRemaining}
						</span>
					</div>
				)}

				{loading && (
					<div className="flex flex-col items-center justify-center gap-4 p-12 opacity-70">
						<Spinner size="lg" />
						<p>{t.loadingForm}</p>
					</div>
				)}

				{error && (
					<div className="p-8 text-center">
						{error.kind === "verification" ? (
							<>
								<p className="mb-4 text-destructive">{t.phoneVerificationRequired}</p>
								<Button asChild>
									<Link href={verifyHref}>{t.verifyPhone}</Link>
								</Button>
							</>
						) : (
							<>
								<p className="mb-4 text-destructive">
									{error.kind === "failed" && t.loadFormFailed}
									{error.message}
								</p>
								<Button asChild variant="secondary">
									<Link href={eventPath}>{t.reselectTicket}</Link>
								</Button>
							</>
						)}
					</div>
				)}

				{!loading && !error && (
					<form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
						{visibleFields.map(field => (
							<FormField
								key={field.id}
								field={field}
								value={formData[field.id]}
								onValueChange={onValueChange}
								pleaseSelectText={t.pleaseSelect}
								error={fieldErrors[field.id]}
								disabled={isSubmitting}
							/>
						))}

						<div data-field-id={REFERRAL_FIELD_ID}>
							<Text
								label={t.referralCodeOptional}
								id={REFERRAL_FIELD_ID}
								value={referralCode}
								required={false}
								disabled={isSubmitting}
								hint={referrerName ? t.referredBy + referrerName : undefined}
								error={referralError}
								onChange={e => onReferralCodeChange(e.target.value)}
								placeholder={t.referralCode}
							/>
							{isReferralLoadFailed && (
								<div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-3 text-sm">
									<p>{t.referralCodeLoadFailed}</p>
									<Button type="button" size="sm" disabled={isSubmitting} onClick={onReferralReload}>
										{t.reload}
									</Button>
								</div>
							)}
						</div>

						<div data-field-id={TERMS_FIELD_ID}>
							<Checkbox
								id={TERMS_FIELD_ID}
								required
								checked={agreeToTerms}
								disabled={isSubmitting}
								error={termsError}
								onChange={e => onAgreeChange(e.target.checked)}
								label={
									<span>
										{t.agreeToTermsPrefix}
										<Link href="/terms" target="_blank" className="underline underline-offset-2">
											{t.termsLinkText}
										</Link>
									</span>
								}
							/>
						</div>

						<div className="flex justify-center pt-2">
							<Button type="submit" isLoading={isSubmitting} size="lg" className="w-full sm:w-auto">
								{t.submitRegistration}
							</Button>
						</div>
					</form>
				)}
			</section>
		</main>
	);
}

export default function FormPage({ userId }: { userId: string }) {
	const router = useRouter();
	const locale = useLocale();
	const pathname = usePathname();
	const params = useParams();
	const { showAlert } = useAlert();
	const eventSlug = params.event as string;

	const [{ loading, error, formFields, ticketId, ticketName, isSubmitting }, dispatchFormPage] = useReducer(formPageReducer, {
		loading: true,
		error: null,
		formFields: [],
		ticketId: null,
		ticketName: null,
		isSubmitting: false
	});
	const [{ formData, referralCode, agreeToTerms }, dispatchAutosavedForm] = useReducer(autosavedFormReducer, {
		formData: {},
		referralCode: "",
		agreeToTerms: false
	});
	const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
	const [termsError, setTermsError] = useState<string | undefined>();
	// Time conditions are evaluated against this clock; it is refreshed periodically and on submit.
	const [now, setNow] = useState(() => new Date());
	const [referral, setReferral] = useState<{ code: string; referrerName: string | null; isValid: boolean; isOwnCode: boolean } | null>(null);
	const [isReferralLoadFailed, setIsReferralLoadFailed] = useState(false);
	const [hold, setHold] = useState<{ id: string; expiresAt: number } | null>(null);
	const [holdNow, setHoldNow] = useState(() => serverNow().getTime());
	const holdRequestRef = useRef<ReturnType<typeof registrationsAPI.hold> | null>(null);
	const holdExpiryHandledRef = useRef(false);
	const eventIdRef = useRef<string | null>(null);
	const invitationCodeRef = useRef("");
	const autosaveRestoredRef = useRef(false);
	const referralEditedRef = useRef(false);

	const autosaveKey = ticketId ? `formAutosave_${ticketId}` : null;
	const eventPath = pathname.replace(/\/form$/, "");
	const verifyHref = `/verify?redirect=${encodeURIComponent(pathname)}`;

	const t = getTranslations(locale, formPageTranslations);

	const handleValueChange = useCallback((fieldId: string, value: string | boolean | string[]) => {
		dispatchAutosavedForm({ type: "setField", name: fieldId, value });
		setFieldErrors(prev => {
			if (!(fieldId in prev)) return prev;
			const { [fieldId]: _cleared, ...rest } = prev;
			return rest;
		});
	}, []);

	const handleAgreeChange = useCallback((agree: boolean) => {
		dispatchAutosavedForm({ type: "setAgreeToTerms", agreeToTerms: agree });
		if (agree) setTermsError(undefined);
	}, []);

	const handleReferralCodeChange = useCallback(
		(code: string) => {
			referralEditedRef.current = true;
			storeTypedReferralCode(eventSlug, code);
			setIsReferralLoadFailed(false);
			dispatchAutosavedForm({ type: "setReferralCode", referralCode: code });
		},
		[eventSlug]
	);

	const loadReferralCode = useCallback(
		async (eventId: string) => {
			setIsReferralLoadFailed(false);
			const code = await loadFormReferralCode(eventSlug, eventId);
			if (referralEditedRef.current) return;
			setIsReferralLoadFailed(code === undefined);
			dispatchAutosavedForm({ type: "setReferralCode", referralCode: code ?? "" });
		},
		[eventSlug]
	);

	useEffect(() => {
		const timer = setInterval(() => setNow(new Date()), VISIBILITY_REFRESH_MS);
		return () => clearInterval(timer);
	}, []);

	const visibleIds = useMemo(() => {
		if (!ticketId) return new Set(formFields.map(field => field.id));
		return getVisibleFieldIds(formFields, { ticketId, formData, now });
	}, [formFields, ticketId, formData, now]);

	const visibleFields = useMemo(() => formFields.filter(field => visibleIds.has(field.id)), [formFields, visibleIds]);

	const holdExpiresAt = hold?.expiresAt ?? null;
	const holdRemainingMs = holdExpiresAt === null ? null : holdExpiresAt - holdNow;

	useEffect(() => {
		if (holdExpiresAt === null) return;
		const timer = setInterval(() => setHoldNow(serverNow().getTime()), 1000);
		return () => clearInterval(timer);
	}, [holdExpiresAt]);

	const isHoldExpired = holdRemainingMs !== null && holdRemainingMs <= 0;

	useEffect(() => {
		// Handle expiry only once, and never while a submission is in flight (the server decides that one).
		if (!isHoldExpired || isSubmitting || holdExpiryHandledRef.current) return;
		holdExpiryHandledRef.current = true;
		showAlert(t.holdExpired, "warning");
		router.push(eventPath);
	}, [isHoldExpired, isSubmitting, showAlert, router, eventPath, t.holdExpired]);

	async function handleBack() {
		// Give the seat back right away instead of waiting for the hold to expire
		if (hold && !isSubmitting) {
			await registrationsAPI.cancel(hold.id).catch(() => undefined);
		}
		router.push(eventPath);
	}

	async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
		e.preventDefault();

		const eventId = eventIdRef.current;
		if (!ticketId || !eventId) {
			showAlert(t.incompleteFormAlert, "warning");
			router.push("/");
			return;
		}
		if (isSubmitting) return;

		const submitTime = new Date();
		setNow(submitTime);
		const context = { ticketId, formData, now: submitTime };

		const messages = getFormErrorMessages(validateFormData(formFields, context), locale, formFields);
		const missingTerms = !agreeToTerms;
		setFieldErrors(messages);
		setTermsError(missingTerms ? t.termsRequired : undefined);

		const firstInvalidId = formFields.find(field => messages[field.id])?.id ?? (missingTerms ? TERMS_FIELD_ID : undefined);
		if (firstInvalidId) {
			showAlert(t.checkFields, "error");
			focusFormField(firstInvalidId);
			return;
		}

		dispatchFormPage({ type: "submitStarted" });
		try {
			const registrationData = {
				eventId,
				ticketId,
				formData: pruneFormData(formData, getVisibleFieldIds(formFields, context)),
				invitationCode: invitationCodeRef.current.trim() || undefined,
				referralCode: referralCode.trim() || undefined
			};

			const result = await registrationsAPI.create(registrationData);

			if (result.success) {
				localStorage.removeItem(ticketSelectionStorageKey);
				localStorage.removeItem(legacyTicketSelectionStorageKey);
				clearStoredReferral(eventSlug);
				localStorage.removeItem("invitationCode");
				// Clear autosaved form data on successful submission
				if (autosaveKey) {
					localStorage.removeItem(autosaveKey);
				}
				router.push(`${eventPath}/success`);
			} else {
				throw new Error(result.message || "Registration failed");
			}
		} catch (error) {
			const serverErrors = getFormErrorsFromApiError(error);
			const serverMessage = error instanceof Error ? error.message : "";
			if (isHttpStatus(error, 422) && serverMessage.includes("推薦碼")) {
				// The only thing wrong is the optional referral code, so point at it instead of just saying that the registration failed.
				const isOwnCode = serverMessage.includes("自己");
				setReferral({ code: referralCode.trim(), referrerName: null, isValid: false, isOwnCode });
				showAlert(isOwnCode ? t.referralCodeOwn : t.referralCodeInvalid, "error");
				focusFormField(REFERRAL_FIELD_ID);
			} else if (serverErrors) {
				// The server disagrees with this form (validation rules or a time window changed meanwhile).
				const refreshed = new Date();
				setNow(refreshed);
				const messagesFromServer = getFormErrorMessages(serverErrors, locale, formFields);
				const refreshedVisible = getVisibleFieldIds(formFields, { ticketId, formData, now: refreshed });
				const shown = formFields.filter(field => messagesFromServer[field.id] && refreshedVisible.has(field.id));
				setFieldErrors(messagesFromServer);
				if (shown.length > 0) {
					showAlert(t.checkFields, "error");
					focusFormField(shown[0].id);
				} else {
					showAlert(t.formChanged, "warning");
				}
			} else {
				showAlert(t.registrationFailedAlert + (serverMessage || t.unknownError), "error");
			}
			dispatchFormPage({ type: "submitFailed" });
		}
	}

	useEffect(() => {
		async function initForm() {
			try {
				const parsedData = readStoredTicketSelection();
				if (!parsedData?.ticketId || !parsedData.eventId) {
					dispatchFormPage({ type: "unavailable", message: t.noTicketAlert });
					return;
				}

				const [currentEvent, ticketResponse] = await Promise.all([eventsAPI.findBySlug(eventSlug), ticketsAPI.getTicket(parsedData.ticketId)]);

				// The stored ticket must belong to the event in the URL, otherwise it is left over from another event.
				if (!currentEvent) {
					dispatchFormPage({ type: "loadFailed", message: t.eventNotFound });
					return;
				}
				if (currentEvent.id !== parsedData.eventId) {
					dispatchFormPage({ type: "unavailable", message: t.noTicketAlert });
					return;
				}

				dispatchFormPage({ type: "ticketLoaded", ticketId: parsedData.ticketId });
				eventIdRef.current = parsedData.eventId;

				// Filled in right away with what this browser knows, then again with the code on the account. The form doesn't wait for it.
				if (!referralEditedRef.current) {
					dispatchAutosavedForm({ type: "setReferralCode", referralCode: resolveFormReferralCode(readStoredReferral(eventSlug), undefined, Date.now()) ?? "" });
				}
				if (currentEvent.salePhase) void loadReferralCode(currentEvent.id);
				invitationCodeRef.current = parsedData.invitationCode || "";

				if (!ticketResponse.success) {
					throw new Error(ticketResponse.message || t.loadTicketFailed);
				}

				const ticket = ticketResponse.data;

				if (ticket.requireSmsVerification) {
					try {
						const smsStatus = await smsVerificationAPI.getStatus();
						if (!smsStatus?.data?.phoneVerified) {
							dispatchFormPage({ type: "verificationRequired" });
							return;
						}
					} catch (error) {
						console.error("Failed to check SMS verification status:", error);
						// 不能檢查就先導過去
						dispatchFormPage({ type: "verificationRequired" });
						return;
					}
				}

				const currentTime = serverNow();
				if (isTicketExpired(ticket, currentTime)) {
					dispatchFormPage({ type: "unavailable", message: t.ticketSaleEnded });
					return;
				}

				if (isTicketNotYetAvailable(ticket, currentTime)) {
					dispatchFormPage({ type: "unavailable", message: t.ticketNotYetAvailable });
					return;
				}

				// Reserve the seat while the form is filled out. It is idempotent: the ticket page may already have
				// taken it, and the ref keeps a dev-mode double mount from sending two requests.
				try {
					holdRequestRef.current ??= registrationsAPI.hold({ eventId: parsedData.eventId, ticketId: parsedData.ticketId, invitationCode: parsedData.invitationCode || undefined });
					const heldSeat = await holdRequestRef.current;
					setHold({ id: heldSeat.data.id, expiresAt: heldSeat.data.holdExpiresAt.getTime() });
					setHoldNow(serverNow().getTime());
				} catch (error) {
					holdRequestRef.current = null;
					const message = error instanceof Error && error.message ? error.message : t.unknownError;
					dispatchFormPage({ type: "unavailable", message: message.includes("已售完") ? t.ticketSoldOut : message });
					return;
				}

				const formFieldsData = await ticketsAPI.getFormFields(parsedData.ticketId);
				if (!formFieldsData.success) {
					throw new Error(formFieldsData.message || t.loadFormFieldsFailed);
				}

				dispatchFormPage({ type: "formLoaded", formFields: normalizeTicketFormFields(formFieldsData.data || [], parsedData.eventId), ticketName: ticket.name });
			} catch (error) {
				console.error("Failed to initialize form:", error);
				dispatchFormPage({ type: "loadFailed", message: error instanceof Error && error.message ? error.message : t.unknownError });
			}
		}

		rememberReferralLink(eventSlug);
		claimStoredReferral(eventSlug, userId);
		void initForm();
	}, [eventSlug, userId, loadReferralCode, t.noTicketAlert, t.eventNotFound, t.ticketSaleEnded, t.ticketNotYetAvailable, t.ticketSoldOut, t.unknownError, t.loadTicketFailed, t.loadFormFieldsFailed]);

	// Look up who the code belongs to so the form can show the referrer next to it.
	useEffect(() => {
		const code = referralCode.trim();
		const eventId = eventIdRef.current;
		if (loading || !code || !eventId) return;

		let cancelled = false;
		const timer = setTimeout(async () => {
			try {
				const result = await referralsAPI.validate({ code, eventId });
				if (cancelled) return;
				const data = result.success ? result.data : null;
				setReferral({ code, isValid: !!data?.isValid, isOwnCode: !!data?.isOwnCode, referrerName: data?.isValid ? (data.referrerName ?? null) : null });
			} catch {
				if (!cancelled) setReferral(null);
			}
		}, 400);

		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [referralCode, loading]);

	useEffect(() => {
		if (!autosaveKey || error || !autosaveRestoredRef.current) return;

		// Consent is deliberately not saved: it has to be given again on every visit.
		localStorage.setItem(autosaveKey, JSON.stringify({ formData, savedAt: Date.now() }));
	}, [autosaveKey, error, formData]);

	useEffect(() => {
		if (!autosaveKey || loading || error || autosaveRestoredRef.current) return;

		try {
			const savedData = localStorage.getItem(autosaveKey);
			if (savedData) {
				const parsed = parseAutosave(savedData);

				const twentyFourHours = 24 * 60 * 60 * 1000;
				if (parsed?.savedAt && Date.now() - parsed.savedAt < twentyFourHours) {
					// Only answers to fields that still exist can be restored.
					const fieldIds = new Set(formFields.map(field => field.id));
					const savedAnswers = toFormData(parsed.formData);
					const restoredAnswers = Object.fromEntries(Object.entries(savedAnswers).filter(([fieldId]) => fieldIds.has(fieldId)));

					if (Object.keys(restoredAnswers).length > 0) {
						dispatchAutosavedForm({ type: "restore", formData: restoredAnswers });
						showAlert(t.autosaveRestored, "info");
					}
				} else {
					localStorage.removeItem(autosaveKey);
				}
			}
		} catch (error) {
			console.error("Failed to restore autosaved form data:", error);
		}

		autosaveRestoredRef.current = true;
	}, [autosaveKey, loading, error, formFields, showAlert, t.autosaveRestored]);

	const checkedReferral = referral?.code === referralCode.trim() ? referral : null;

	return (
		<RegistrationFormView
			t={t}
			loading={loading}
			error={error}
			eventPath={eventPath}
			verifyHref={verifyHref}
			ticketName={ticketName ? getLocalizedText(ticketName, locale) : ""}
			visibleFields={visibleFields}
			formData={formData}
			fieldErrors={fieldErrors}
			termsError={termsError}
			referralCode={referralCode}
			referrerName={checkedReferral?.referrerName ?? null}
			referralError={checkedReferral && !checkedReferral.isValid ? (checkedReferral.isOwnCode ? t.referralCodeOwn : t.referralCodeInvalid) : undefined}
			isReferralLoadFailed={isReferralLoadFailed}
			agreeToTerms={agreeToTerms}
			isSubmitting={isSubmitting}
			holdRemaining={holdRemainingMs === null ? null : formatHoldRemaining(holdRemainingMs)}
			onBack={() => void handleBack()}
			onSubmit={handleSubmit}
			onValueChange={handleValueChange}
			onAgreeChange={handleAgreeChange}
			onReferralCodeChange={handleReferralCodeChange}
			onReferralReload={() => eventIdRef.current && void loadReferralCode(eventIdRef.current)}
		/>
	);
}
