"use client";

import { FormField } from "@/components/form/FormField";
import { InlineMarkdown } from "@/components/MarkdownContent";
import PageSpinner from "@/components/PageSpinner";
import Spinner from "@/components/Spinner";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useAlert } from "@/contexts/AlertContext";
import { getTranslations } from "@/i18n/helpers";
import { Link, useRouter } from "@/i18n/navigation";
import { registrationsAPI, ticketsAPI } from "@/lib/api/endpoints";
import { focusFormField, getFormErrorMessages, getFormErrorsFromApiError, normalizeTicketFormFields, toFormData } from "@/lib/utils/formFields";
import { getLocalizedText } from "@/lib/utils/localization";
import { formatDateTime } from "@/lib/utils/timezone";
import type { FormDataType } from "@/lib/types/data";
import { getVisibleFieldIds, optionValues, Registration, TicketFormField, validateFormData } from "@sitcontix/types";
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock, ExternalLink, MapPin, Pencil, Save, Ticket, X, XCircle } from "lucide-react";
import { useLocale } from "next-intl";
import { useParams, useSearchParams } from "next/navigation";
import React, { Suspense, useCallback, useEffect, useReducer, useState } from "react";

type RegistrationDetailState = {
	loading: boolean;
	error: string | null;
	registration: Registration | null;
	formFields: TicketFormField[];
	formData: FormDataType;
	isEditing: boolean;
	isSaving: boolean;
	isCancelling: boolean;
};

type RegistrationDetailAction =
	| { type: "loadFailed"; error: string }
	| { type: "loaded"; registration: Registration; formFields: TicketFormField[]; formData: FormDataType }
	| { type: "fieldChanged"; name: string; value: string | boolean | string[] }
	| { type: "editStarted" }
	| { type: "editCancelled" }
	| { type: "saveStarted" }
	| { type: "saveFinished" }
	| { type: "saveSucceeded"; formData: Record<string, unknown> }
	| { type: "cancelStarted" }
	| { type: "cancelFinished" }
	| { type: "cancelSucceeded" };

function registrationDetailReducer(state: RegistrationDetailState, action: RegistrationDetailAction): RegistrationDetailState {
	switch (action.type) {
		case "loadFailed":
			return { ...state, loading: false, error: action.error };
		case "loaded":
			return {
				...state,
				loading: false,
				error: null,
				registration: action.registration,
				formFields: action.formFields,
				formData: action.formData
			};
		case "fieldChanged":
			return { ...state, formData: { ...state.formData, [action.name]: action.value } };
		case "editStarted":
			return { ...state, isEditing: true };
		case "editCancelled":
			return { ...state, isEditing: false, formData: toFormData(state.registration?.formData) };
		case "saveStarted":
			return { ...state, isSaving: true };
		case "saveFinished":
			return { ...state, isSaving: false };
		case "saveSucceeded":
			return state.registration
				? {
						...state,
						isEditing: false,
						registration: { ...state.registration, formData: action.formData },
						formData: toFormData(action.formData)
					}
				: state;
		case "cancelStarted":
			return { ...state, isCancelling: true };
		case "cancelFinished":
			return { ...state, isCancelling: false };
		case "cancelSucceeded":
			return state.registration
				? {
						...state,
						registration: { ...state.registration, status: "cancelled", canEdit: false, canCancel: false }
					}
				: state;
		default:
			return state;
	}
}

function formatDate(date: Date | null | undefined, notAvailable: string) {
	if (!date) return notAvailable;
	return formatDateTime(date);
}

const registrationDetailTranslations = {
	myRegistration: {
		"zh-Hant": "我的報名",
		en: "My Registration"
	},
	loading: {
		"zh-Hant": "載入中...",
		en: "Loading..."
	},
	loadFailed: {
		"zh-Hant": "載入失敗：",
		en: "Failed to load: "
	},
	backToSuccessPage: {
		"zh-Hant": "返回報名成功頁面",
		en: "Back to Registration Success Page"
	},
	goToSuccessPage: {
		"zh-Hant": "前往報名成功頁面",
		en: "Go to Registration Success Page"
	},
	backToRegistrations: {
		"zh-Hant": "返回我的報名列表",
		en: "Back to My Registrations"
	},
	eventInfo: {
		"zh-Hant": "活動資訊",
		en: "Event Information"
	},
	eventName: {
		"zh-Hant": "活動名稱",
		en: "Event Name"
	},
	eventLocation: {
		"zh-Hant": "活動地點",
		en: "Event Location"
	},
	eventTime: {
		"zh-Hant": "活動時間",
		en: "Event Time"
	},
	ticketInfo: {
		"zh-Hant": "票券資訊",
		en: "Ticket Information"
	},
	ticketType: {
		"zh-Hant": "票種",
		en: "Ticket Type"
	},
	ticketPrice: {
		"zh-Hant": "價格",
		en: "Price"
	},
	registrationStatus: {
		"zh-Hant": "報名狀態",
		en: "Registration Status"
	},
	statusConfirmed: {
		"zh-Hant": "已確認",
		en: "Confirmed"
	},
	statusCancelled: {
		"zh-Hant": "已取消",
		en: "Cancelled"
	},
	statusPending: {
		"zh-Hant": "待處理",
		en: "Pending"
	},
	registrationInfo: {
		"zh-Hant": "報名資料",
		en: "Registration Information"
	},
	edit: {
		"zh-Hant": "編輯",
		en: "Edit"
	},
	cancel: {
		"zh-Hant": "取消",
		en: "Cancel"
	},
	save: {
		"zh-Hant": "儲存",
		en: "Save"
	},
	saving: {
		"zh-Hant": "儲存中...",
		en: "Saving..."
	},
	saveSuccess: {
		"zh-Hant": "儲存成功！",
		en: "Saved successfully!"
	},
	saveFailed: {
		"zh-Hant": "儲存失敗：",
		en: "Failed to save: "
	},
	cannotEdit: {
		"zh-Hant": "此報名無法編輯",
		en: "This registration cannot be edited"
	},
	yes: { "zh-Hant": "是", en: "Yes" },
	no: { "zh-Hant": "否", en: "No" },
	checkFields: {
		"zh-Hant": "請檢查標示的欄位後再儲存",
		en: "Please check the highlighted fields and save again"
	},
	pleaseSelect: {
		"zh-Hant": "請選擇...",
		en: "Please select..."
	},
	notFound: {
		"zh-Hant": "找不到報名記錄",
		en: "Registration not found"
	},
	registeredAt: {
		"zh-Hant": "報名時間",
		en: "Registered At"
	},
	free: {
		"zh-Hant": "免費",
		en: "Free"
	},
	cancelRegistration: {
		"zh-Hant": "取消報名",
		en: "Cancel Registration"
	},
	cancelCancelRegistration: {
		"zh-Hant": "算了",
		en: "Never mind"
	},
	cancelConfirm: {
		"zh-Hant": "確定要取消此報名嗎？您將無法再次編輯或恢復此報名。",
		en: "Are you sure you want to cancel this registration? You will not be able to edit or recover this registration again."
	},
	cancelling: {
		"zh-Hant": "取消中...",
		en: "Cancelling..."
	},
	cancelSuccess: {
		"zh-Hant": "報名已成功取消",
		en: "Registration cancelled successfully"
	},
	cancelFailed: {
		"zh-Hant": "取消失敗：",
		en: "Failed to cancel: "
	},
	cannotCancel: {
		"zh-Hant": "此報名無法取消",
		en: "This registration cannot be cancelled"
	},
	notAvailable: {
		"zh-Hant": "未提供",
		en: "N/A"
	},
	unknownError: {
		"zh-Hant": "未知的錯誤",
		en: "Unknown error"
	}
};

type RegistrationDetailTranslations = Record<string, string>;

const statusStyles: Record<string, { icon: typeof CheckCircle2; className: string }> = {
	confirmed: { icon: CheckCircle2, className: "text-green-600 dark:text-green-400" },
	cancelled: { icon: XCircle, className: "text-red-600 dark:text-red-400" },
	pending: { icon: Clock, className: "text-orange-600 dark:text-orange-400" }
};

function RegistrationTicket({ registration, locale, t }: { registration: Registration; locale: string; t: RegistrationDetailTranslations }) {
	const status = statusStyles[registration.status] ?? statusStyles.pending;
	const StatusIcon = status.icon;
	const statusLabel =
		registration.status === "confirmed" ? t.statusConfirmed : registration.status === "cancelled" ? t.statusCancelled : registration.status === "pending" ? t.statusPending : registration.status;
	const locationText = getLocalizedText(registration.event?.locationText, locale);
	const isCancelled = registration.status === "cancelled";
	const price = registration.ticket?.price ? new Intl.NumberFormat(locale, { style: "currency", currency: "TWD", maximumFractionDigits: 0 }).format(registration.ticket.price) : t.free;

	return (
		<div className={`ticket ticket-static w-full ${isCancelled ? "opacity-70 grayscale" : ""}`}>
			<div className="ticket-body">
				<div className="ticket-main space-y-3 p-6!">
					<div className="flex flex-wrap items-center gap-2 text-sm">
						<span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 font-medium dark:bg-gray-700/60">
							<Ticket size={14} />
							{getLocalizedText(registration.ticket?.name || {}, locale)}
						</span>
						<span className="text-gray-600 dark:text-gray-300">{price}</span>
					</div>
					<h1 className="text-2xl font-bold leading-tight md:text-3xl">{getLocalizedText(registration.event?.name || {}, locale)}</h1>
					<div className="max-w-32 border-t-2 border-dashed border-gray-400" />
					<div className="flex flex-col gap-2 text-sm md:text-base">
						<div className="flex items-start gap-3">
							<CalendarDays size={18} className="mt-0.5 shrink-0" />
							<span>
								{formatDate(registration.event?.startDate, t.notAvailable)}
								<span className="mx-1.5 text-gray-500">→</span>
								{formatDate(registration.event?.endDate, t.notAvailable)}
							</span>
						</div>
						{locationText && (
							<div className="flex items-start gap-3">
								<MapPin size={18} className="mt-0.5 shrink-0" />
								{registration.event?.mapLink ? (
									<a href={registration.event.mapLink} target="_blank" rel="noopener noreferrer" className="flex items-center text-blue-500 hover:underline dark:text-blue-400">
										{locationText}
										<ExternalLink size={14} className="ml-1 shrink-0" />
									</a>
								) : (
									<span>{locationText}</span>
								)}
							</div>
						)}
					</div>
					<p className="pt-1 text-xs text-gray-500 dark:text-gray-400">
						{t.registeredAt} · {formatDate(registration.createdAt, t.notAvailable)}
					</p>
				</div>
				<div className="ticket-stub">
					<StatusIcon size={32} strokeWidth={1.5} className={status.className} />
					<span className={`text-sm font-bold ${status.className}`}>{statusLabel}</span>
					<div className="ticket-barcode" />
				</div>
			</div>
		</div>
	);
}

function displayAnswer(field: TicketFormField, value: FormDataType[string] | undefined, locale: string, t: RegistrationDetailTranslations) {
	// Answers are stored as one of the option's labels (see getOptionValue); show them in the viewer's language.
	const localize = (answer: string) => {
		const option = field.options?.find(opt => optionValues(opt).includes(answer));
		return option ? getLocalizedText(option, locale) : answer;
	};

	if (Array.isArray(value)) return value.length > 0 ? value.map(localize).join(", ") : "-";
	if (typeof value === "boolean") return value ? t.yes : t.no;
	return value ? localize(value) : "-";
}

function RegistrationFormSection({
	registration,
	formFields,
	visibleFieldIds,
	formData,
	fieldErrors,
	isEditing,
	isSaving,
	locale,
	t,
	onEdit,
	editActions,
	cancelAction,
	onValueChange
}: {
	registration: Registration;
	formFields: TicketFormField[];
	visibleFieldIds: Set<string>;
	formData: FormDataType;
	fieldErrors: Record<string, string>;
	isEditing: boolean;
	isSaving: boolean;
	locale: string;
	t: RegistrationDetailTranslations;
	onEdit: () => void;
	editActions: React.ReactNode;
	cancelAction: React.ReactNode;
	onValueChange: (fieldId: string, value: string | boolean | string[]) => void;
}) {
	// While editing only the fields that apply are shown; when reading, a hidden field still shows an answer that was stored earlier.
	const shownFields = formFields.filter(field => visibleFieldIds.has(field.id) || (!isEditing && formData[field.id] !== undefined && formData[field.id] !== ""));

	return (
		<>
			<section className={`rounded-lg border-2 bg-(--background-secondary) transition-colors ${isEditing ? "border-blue-500 dark:border-blue-400" : "border-gray-300 dark:border-gray-600"}`}>
				<header className="flex items-center justify-between gap-4 border-b-2 border-dashed border-gray-300 px-6 py-4 dark:border-gray-600">
					<div>
						<h2 className="text-xl font-bold">{t.registrationInfo}</h2>
						{!registration.canEdit && <p className="mt-1 text-sm text-(--text-secondary)">{t.cannotEdit}</p>}
					</div>
					{!isEditing && registration.canEdit && (
						<Button onClick={onEdit} size="sm" variant="secondary">
							<Pencil size={16} />
							{t.edit}
						</Button>
					)}
				</header>
				<div className="p-6">
					{/* Fields are disabled while saving so edits made during the request are not overwritten by its response. */}
					<fieldset disabled={isSaving} className={isEditing ? "m-0 flex min-w-0 flex-col gap-6 border-0 p-0" : "m-0 grid min-w-0 grid-cols-1 gap-x-8 gap-y-5 border-0 p-0 sm:grid-cols-2"}>
						{shownFields.map(field => {
							const fieldId = field.id;
							if (isEditing) {
								return (
									<FormField key={fieldId} field={field} value={formData[fieldId]} onValueChange={onValueChange} pleaseSelectText={t.pleaseSelect} error={fieldErrors[fieldId]} disabled={isSaving} />
								);
							}
							const answer = displayAnswer(field, formData[fieldId], locale, t);
							return (
								<div key={fieldId} className={`min-w-0 ${field.type === "textarea" ? "sm:col-span-2" : ""}`}>
									<div className="mb-1 text-xs font-medium uppercase tracking-wide text-(--text-secondary)">
										<InlineMarkdown content={getLocalizedText(field.name, locale)} />
									</div>
									<div className={`whitespace-pre-wrap wrap-break-word text-base ${answer === "-" ? "text-(--text-secondary)" : ""}`}>{answer}</div>
								</div>
							);
						})}
					</fieldset>
					{isEditing && <div className="mt-8 flex justify-center gap-4">{editActions}</div>}
				</div>
			</section>
			{registration.canCancel && registration.status !== "cancelled" && (
				<section className="flex flex-col items-start justify-between gap-4 rounded-lg border-2 border-dashed border-red-300 p-6 sm:flex-row sm:items-center dark:border-red-500/50">
					<div>
						<h2 className="text-lg font-bold">{t.cancelRegistration}</h2>
						<p className="mt-1 text-sm text-(--text-secondary)">{t.cancelConfirm}</p>
					</div>
					<div className="shrink-0">{cancelAction}</div>
				</section>
			)}
		</>
	);
}

function MyRegistrationPageContent() {
	const router = useRouter();
	const locale = useLocale();
	const { showAlert } = useAlert();
	const params = useParams();
	const searchParams = useSearchParams();
	const isFromMyRegistrations = searchParams.get("h") != null;
	const registrationId = params?.id as string;

	const [{ loading, error, registration, formFields, formData, isEditing, isSaving, isCancelling }, dispatchRegistrationDetail] = useReducer(registrationDetailReducer, {
		loading: true,
		error: null,
		registration: null,
		formFields: [],
		formData: {},
		isEditing: false,
		isSaving: false,
		isCancelling: false
	});

	const t = getTranslations(locale, registrationDetailTranslations);

	const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

	const handleValueChange = useCallback((fieldId: string, value: string | boolean | string[]) => {
		dispatchRegistrationDetail({ type: "fieldChanged", name: fieldId, value });
		setFieldErrors(prev => {
			if (!(fieldId in prev)) return prev;
			const { [fieldId]: _cleared, ...rest } = prev;
			return rest;
		});
	}, []);

	const visibleFieldIds = registration ? getVisibleFieldIds(formFields, { ticketId: registration.ticketId, formData, now: new Date() }) : new Set<string>();

	async function handleSave() {
		if (!registration || !registration.canEdit) {
			showAlert(t.cannotEdit, "warning");
			return;
		}

		const messages = getFormErrorMessages(validateFormData(formFields, { ticketId: registration.ticketId, formData, now: new Date() }, registration.formData), locale, formFields);
		setFieldErrors(messages);
		const firstInvalidId = formFields.find(field => messages[field.id])?.id;
		if (firstInvalidId) {
			showAlert(t.checkFields, "error");
			focusFormField(firstInvalidId);
			return;
		}

		dispatchRegistrationDetail({ type: "saveStarted" });
		try {
			const result = await registrationsAPI.update(registrationId, { formData });

			if (result.success) {
				showAlert(t.saveSuccess, "success");
				dispatchRegistrationDetail({ type: "saveSucceeded", formData: result.data.formData });
			} else {
				throw new Error(result.message || t.unknownError);
			}
		} catch (error) {
			console.error("Save error:", error);
			const serverErrors = getFormErrorsFromApiError(error);
			if (serverErrors) {
				const serverMessages = getFormErrorMessages(serverErrors, locale, formFields);
				setFieldErrors(serverMessages);
				showAlert(t.checkFields, "error");
				const firstServerError = formFields.find(field => serverMessages[field.id])?.id;
				if (firstServerError) focusFormField(firstServerError);
			} else {
				showAlert(t.saveFailed + (error instanceof Error && error.message ? error.message : t.unknownError), "error");
			}
		} finally {
			dispatchRegistrationDetail({ type: "saveFinished" });
		}
	}

	function handleCancelEdit() {
		setFieldErrors({});
		dispatchRegistrationDetail({ type: "editCancelled" });
	}

	async function handleCancelRegistration() {
		if (!registration || !registration.canCancel) {
			showAlert(t.cannotCancel, "warning");
			return;
		}

		dispatchRegistrationDetail({ type: "cancelStarted" });
		try {
			const result = await registrationsAPI.cancel(registrationId);

			if (result.success) {
				showAlert(t.cancelSuccess, "success");
				dispatchRegistrationDetail({ type: "cancelSucceeded" });
			} else {
				throw new Error(result.message || t.unknownError);
			}
		} catch (error) {
			console.error("Cancel error:", error);
			showAlert(t.cancelFailed + (error instanceof Error && error.message ? error.message : t.unknownError), "error");
		} finally {
			dispatchRegistrationDetail({ type: "cancelFinished" });
		}
	}

	useEffect(() => {
		async function loadRegistration() {
			try {
				if (!registrationId) {
					dispatchRegistrationDetail({ type: "loadFailed", error: t.notFound });
					return;
				}

				const regResponse = await registrationsAPI.getById(registrationId);
				if (!regResponse.success) {
					throw new Error(regResponse.message || t.notFound);
				}

				const regData = regResponse.data;
				let processedFields: TicketFormField[] = [];

				if (regData.ticketId) {
					const fieldsResponse = await ticketsAPI.getFormFields(regData.ticketId);
					if (fieldsResponse.success) {
						processedFields = normalizeTicketFormFields(fieldsResponse.data || [], regData.eventId);
					}
				}

				dispatchRegistrationDetail({
					type: "loaded",
					registration: regData,
					formFields: processedFields,
					formData: toFormData(regData.formData)
				});
			} catch (error) {
				console.error("Failed to load registration:", error);
				dispatchRegistrationDetail({ type: "loadFailed", error: error instanceof Error && error.message ? error.message : t.unknownError });
			}
		}

		void loadRegistration();
	}, [registrationId, router, t.notFound, t.unknownError]);

	// Only known once the registration has loaded; until then there is no event to go back to
	const successPagePath = registration ? `/${registration.event?.slug || registration.eventId.slice(-6)}/success` : null;

	return (
		<>
			<main>
				<section className="mt-24 md:mt-32 max-w-[900px] mx-auto px-4 mb-16">
					{isFromMyRegistrations ? (
						<div className="flex flex-wrap gap-3">
							<Button variant="secondary" onClick={() => router.push(`/my-registration`)}>
								<ChevronLeft />
								<p>{t.backToRegistrations}</p>
							</Button>
							{successPagePath && (
								<Button variant="secondary" onClick={() => router.push(successPagePath)}>
									<p>{t.goToSuccessPage}</p>
									<ChevronRight />
								</Button>
							)}
						</div>
					) : (
						successPagePath && (
							<Button variant="secondary" onClick={() => router.push(successPagePath)}>
								<ChevronLeft />
								<p>{t.backToSuccessPage}</p>
							</Button>
						)
					)}
					<p className="mb-3 mt-6 text-sm font-medium uppercase tracking-widest text-(--text-secondary)">{t.myRegistration}</p>
					{loading && (
						<div className="flex flex-col items-center justify-center gap-4 p-12 opacity-70">
							<PageSpinner />
							<p>{t.loading}</p>
						</div>
					)}
					{error && (
						<div className="text-center p-8">
							<p className="text-destructive">
								{t.loadFailed}
								{error}
							</p>
							<Link href="/my-registration" className="mt-4 inline-block underline">
								{t.backToRegistrations}
							</Link>
						</div>
					)}
					{!loading && !error && registration && (
						<div className="flex flex-col gap-6">
							<RegistrationTicket registration={registration} locale={locale} t={t} />
							<RegistrationFormSection
								registration={registration}
								formFields={formFields}
								visibleFieldIds={visibleFieldIds}
								formData={formData}
								fieldErrors={fieldErrors}
								isEditing={isEditing}
								isSaving={isSaving}
								locale={locale}
								t={t}
								onEdit={() => dispatchRegistrationDetail({ type: "editStarted" })}
								editActions={
									<>
										<Button onClick={handleSave} disabled={isSaving}>
											{isSaving ? <Spinner size="sm" /> : <Save size={18} />}
											{isSaving ? t.saving : t.save}
										</Button>
										<Button variant="secondary" onClick={handleCancelEdit} disabled={isSaving}>
											<X size={18} />
											{t.cancel}
										</Button>
									</>
								}
								cancelAction={
									<AlertDialog>
										<AlertDialogTrigger asChild>
											<Button variant="destructive" disabled={isCancelling || isEditing}>
												{isCancelling ? <Spinner size="sm" /> : <X size={18} />}
												{isCancelling ? t.cancelling : t.cancelRegistration}
											</Button>
										</AlertDialogTrigger>
										<AlertDialogContent>
											<AlertDialogHeader>
												<AlertDialogTitle>{t.cancelRegistration}</AlertDialogTitle>
												<AlertDialogDescription>{t.cancelConfirm}</AlertDialogDescription>
											</AlertDialogHeader>
											<AlertDialogFooter>
												<AlertDialogCancel>{t.cancelCancelRegistration}</AlertDialogCancel>
												<AlertDialogAction onClick={handleCancelRegistration}>{t.cancelRegistration}</AlertDialogAction>
											</AlertDialogFooter>
										</AlertDialogContent>
									</AlertDialog>
								}
								onValueChange={handleValueChange}
							/>
						</div>
					)}
				</section>
			</main>
		</>
	);
}

export default function MyRegistrationPage() {
	return (
		<Suspense
			fallback={
				<main>
					<section className="mt-24 md:mt-32 max-w-[900px] mx-auto px-4 mb-16">
						<div className="flex flex-col items-center justify-center gap-4 p-12 opacity-70">
							<PageSpinner />
						</div>
					</section>
				</main>
			}
		>
			<MyRegistrationPageContent />
		</Suspense>
	);
}
