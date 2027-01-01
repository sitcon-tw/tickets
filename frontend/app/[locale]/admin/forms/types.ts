import { fromDateTimeLocalString, toDateTimeLocalString } from "@/lib/utils/timezone";
import { stripInlineMarkdown, type EventFormField, type FieldFilter, type FilterCondition, type FormFieldType, type LocalizedText } from "@sitcontix/types";

export const LANGS = [
	{ key: "en", short: "EN", label: "English" },
	{ key: "zh-Hant", short: "繁", label: "繁體中文" }
] as const;
export type LangKey = (typeof LANGS)[number]["key"];

export const FIELD_TYPES: FormFieldType[] = ["text", "textarea", "select", "radio", "checkbox"];

export function typeHasOptions(type: FormFieldType) {
	return type === "select" || type === "radio" || type === "checkbox";
}

/** A filter condition being edited: the time bounds are `datetime-local` input values. */
export type FilterConditionState = Omit<FilterCondition, "startTime" | "endTime"> & {
	startTime?: string;
	endTime?: string;
};

export type FieldFilterState = Omit<FieldFilter, "conditions"> & {
	conditions: FilterConditionState[];
};

export type QuestionOption = {
	id: string;
	en: string;
	"zh-Hant": string;
};

export type Question = {
	id: string;
	labelEn: string;
	labelZhHant: string;
	type: FormFieldType;
	required: boolean;
	descriptionEn: string;
	descriptionZhHant: string;
	placeholder: string;
	validater: string;
	/** Message shown to attendees when their answer does not match `validater`, per language (blank = default message). */
	validaterMessage: Record<LangKey, string>;
	options: QuestionOption[];
	prompts: Record<string, string[]>;
	filters?: FieldFilterState;
	enableOther: boolean;
};

export function newTempId() {
	return "temp-" + crypto.randomUUID();
}

export function isTempId(id: string) {
	return id.startsWith("temp-");
}

export function newOption(partial: Partial<QuestionOption> = {}): QuestionOption {
	return { id: crypto.randomUUID(), en: "", "zh-Hant": "", ...partial };
}

/** The answer stored for an option: its English label, or the Chinese one when there is none (same rule as `getOptionValue`). */
export function optionStoredValue(option: QuestionOption): string {
	return option.en.trim() ? option.en : option["zh-Hant"];
}

/** Ids of options sharing a label with another option in any language (an answer could then mean either of them). */
export function duplicatedOptionIds(options: QuestionOption[]): Set<string> {
	const labels = (option: QuestionOption) => new Set(LANGS.map(lang => option[lang.key].trim().toLowerCase()).filter(Boolean));
	const counts = new Map<string, number>();
	for (const option of options) for (const label of labels(option)) counts.set(label, (counts.get(label) || 0) + 1);
	return new Set(options.filter(option => [...labels(option)].some(label => (counts.get(label) || 0) > 1)).map(option => option.id));
}

function parseOptions(field: EventFormField): QuestionOption[] {
	return (field.options || field.values || []).map(option => newOption({ en: option["en"] || "", "zh-Hant": option["zh-Hant"] || "" }));
}

function toLocalInput(value: Date | null | undefined): string | undefined {
	if (!value || Number.isNaN(value.getTime())) return undefined;
	return toDateTimeLocalString(value);
}

function toLangRecord(value: LocalizedText | null | undefined): Record<LangKey, string> {
	return { en: value?.["en"] || "", "zh-Hant": value?.["zh-Hant"] || "" };
}

/** Converts an API form field into editable state. */
export function fieldToQuestion(field: EventFormField, id: string = field.id): Question {
	const name = field.name;
	const description: LocalizedText = field.description ?? {};
	const nameEn = name["en"] || "";

	const filters: FieldFilterState | undefined = field.filters
		? {
				enabled: field.filters.enabled,
				action: field.filters.action,
				operator: field.filters.operator,
				conditions: (field.filters.conditions || []).map(condition => ({
					...condition,
					startTime: toLocalInput(condition.startTime),
					endTime: toLocalInput(condition.endTime)
				}))
			}
		: undefined;

	return {
		id,
		labelEn: nameEn,
		// A name only in some other language still has to show up somewhere
		labelZhHant: name["zh-Hant"] || (nameEn ? "" : Object.values(name).find(Boolean) || ""),
		type: field.type,
		required: field.required || false,
		descriptionEn: description["en"] || "",
		descriptionZhHant: description["zh-Hant"] || "",
		placeholder: field.placeholder || "",
		validater: field.validater || "",
		validaterMessage: toLangRecord(field.validaterMessage),
		options: parseOptions(field),
		prompts: field.prompts ?? {},
		filters,
		enableOther: field.enableOther || false
	};
}

/** Copies fields from another event: new temp ids, field references remapped, ticket references cleared (tickets belong to the other event). */
export function copyFieldsToQuestions(fields: EventFormField[]): Question[] {
	const sorted = [...fields].sort((a, b) => a.order - b.order);
	const idMap = new Map(sorted.map(field => [field.id, newTempId()]));
	return sorted.map(field => {
		const question = fieldToQuestion(field, idMap.get(field.id) ?? newTempId());
		if (question.filters) {
			question.filters = {
				...question.filters,
				conditions: question.filters.conditions.map(condition => {
					if (condition.type === "ticket") return { ...condition, ticketId: undefined };
					if (condition.type === "field") return { ...condition, fieldId: condition.fieldId ? idMap.get(condition.fieldId) : undefined };
					return condition;
				})
			};
		}
		return question;
	});
}

export function createBlankQuestion(existing: Question[], defaultName: string): Question {
	const names = new Set(existing.map(q => q.labelZhHant.trim().toLowerCase()));
	let n = existing.length + 1;
	while (names.has(`${defaultName} ${n}`.toLowerCase())) n++;
	return {
		id: newTempId(),
		labelEn: "",
		labelZhHant: `${defaultName} ${n}`,
		type: "text",
		required: false,
		descriptionEn: "",
		descriptionZhHant: "",
		placeholder: "",
		validater: "",
		validaterMessage: toLangRecord(null),
		options: [],
		prompts: {},
		enableOther: false
	};
}

export function duplicateQuestion(source: Question, existing: Question[], suffix: { en: string; zhHant: string }): Question {
	const names = new Set(existing.map(q => q.labelZhHant.trim().toLowerCase()));
	const copyName = (label: string, labelSuffix: string, n: number) => (label ? `${label} ${labelSuffix}${n > 1 ? ` ${n}` : ""}` : "");
	let n = 1;
	while (source.labelZhHant && names.has(copyName(source.labelZhHant, suffix.zhHant, n).trim().toLowerCase())) n++;
	return {
		...structuredClone(source),
		id: newTempId(),
		labelEn: copyName(source.labelEn, suffix.en, n),
		labelZhHant: copyName(source.labelZhHant, suffix.zhHant, n),
		options: source.options.map(option => ({ ...option, id: crypto.randomUUID() }))
	};
}

/** Plain-text title for editor lists, selects and dialogs (inline Markdown is stripped). */
export function getQuestionTitle(q: Question, locale: string, fallback = ""): string {
	return stripInlineMarkdown((locale === "zh-Hant" && q.labelZhHant) || q.labelEn || q.labelZhHant || fallback) || fallback;
}

export function serializeFilters(filters: FieldFilterState | undefined): FieldFilter | undefined {
	if (!filters) return undefined;
	return {
		...filters,
		conditions: filters.conditions.map(condition => ({
			...condition,
			startTime: condition.startTime ? fromDateTimeLocalString(condition.startTime) : undefined,
			endTime: condition.endTime ? fromDateTimeLocalString(condition.endTime) : undefined
		}))
	};
}

/** Body shared by create and update requests. */
export function buildFieldData(q: Question) {
	const hasValidater = q.type === "text" || q.type === "textarea";
	const validaterMessage: LocalizedText = hasValidater && q.validater.trim() ? { ...q.validaterMessage } : {};
	return {
		type: q.type,
		name: { en: q.labelEn.trim(), "zh-Hant": q.labelZhHant.trim() },
		description: { en: q.descriptionEn, "zh-Hant": q.descriptionZhHant },
		placeholder: q.placeholder,
		required: q.required,
		validater: hasValidater ? q.validater : "",
		validaterMessage,
		values: typeHasOptions(q.type) ? q.options.map(option => ({ en: option.en.trim() ? option.en : "", "zh-Hant": option["zh-Hant"] })) : [],
		prompts: q.type === "text" ? Object.fromEntries(Object.entries(q.prompts).map(([lang, lines]) => [lang, lines.map(line => line.trim()).filter(Boolean)])) : {},
		filters: serializeFilters(q.filters),
		enableOther: q.type === "radio" || q.type === "checkbox" ? q.enableOther && (q.type === "radio" || q.options.length > 0) : undefined
	};
}

export function questionToEventFormField(q: Question, eventId: string, order: number): EventFormField {
	const data = buildFieldData(q);
	return {
		id: q.id,
		eventId,
		order,
		type: data.type,
		name: data.name,
		description: data.description,
		placeholder: data.placeholder || null,
		required: data.required,
		validater: data.validater || null,
		validaterMessage: Object.values(data.validaterMessage).some(text => text.trim()) ? data.validaterMessage : null,
		values: data.values,
		options: data.values,
		filters: data.filters ?? null,
		prompts: data.prompts,
		enableOther: data.enableOther ?? false
	};
}

export type IssueSection = "content" | "answer" | "conditions";
export type FieldIssue = { fieldId: string; section: IssueSection; message: string };

type IssueMessages = {
	nameRequired: string;
	nameDuplicate: string;
	optionsRequired: string;
	optionNameRequired: string;
	optionDuplicate: string;
	regexInvalid: string;
	filterNoConditions: string;
	conditionNoTicket: string;
	conditionNoField: string;
	conditionMissingField: string;
	conditionNoValue: string;
	conditionNoTime: string;
	conditionTimeOrder: string;
	conditionCircular: string;
};

export function validateQuestions(questions: Question[], m: IssueMessages): FieldIssue[] {
	const issues: FieldIssue[] = [];
	const ids = new Set(questions.map(q => q.id));
	const nameCounts = new Map<string, number>();
	for (const q of questions) {
		const key = q.labelZhHant.trim().toLowerCase();
		nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
	}

	const dependencies = new Map<string, string[]>();
	for (const q of questions) {
		const add = (section: IssueSection, message: string) => issues.push({ fieldId: q.id, section, message });

		if (!q.labelZhHant.trim()) add("content", m.nameRequired);
		else if ((nameCounts.get(q.labelZhHant.trim().toLowerCase()) || 0) > 1) add("content", m.nameDuplicate);

		if (typeHasOptions(q.type)) {
			if (q.options.length === 0 && q.type !== "checkbox") add("answer", m.optionsRequired);
			if (q.options.some(option => !option["zh-Hant"].trim())) add("answer", m.optionNameRequired);
			if (duplicatedOptionIds(q.options).size > 0) add("answer", m.optionDuplicate);
		}

		if ((q.type === "text" || q.type === "textarea") && q.validater.trim()) {
			try {
				RegExp(q.validater);
			} catch {
				add("answer", m.regexInvalid);
			}
		}

		if (q.filters?.enabled) {
			if (q.filters.conditions.length === 0) add("conditions", m.filterNoConditions);
			const refs: string[] = [];
			for (const condition of q.filters.conditions) {
				if (condition.type === "ticket" && !condition.ticketId) add("conditions", m.conditionNoTicket);
				if (condition.type === "field") {
					if (!condition.fieldId) add("conditions", m.conditionNoField);
					else if (condition.fieldId === q.id || !ids.has(condition.fieldId)) add("conditions", m.conditionMissingField);
					else refs.push(condition.fieldId);
					if ((condition.operator || "equals") === "equals" && !condition.value?.trim()) add("conditions", m.conditionNoValue);
				}
				if (condition.type === "time") {
					if (!condition.startTime && !condition.endTime) add("conditions", m.conditionNoTime);
					else if (condition.startTime && condition.endTime && condition.startTime > condition.endTime) add("conditions", m.conditionTimeOrder);
				}
			}
			dependencies.set(q.id, refs);
		}
	}

	// A field whose visibility depends (directly or not) on itself can never be resolved.
	for (const id of dependencies.keys()) {
		const seen = new Set<string>();
		const stack = [...(dependencies.get(id) || [])];
		let cyclic = false;
		while (stack.length > 0 && !cyclic) {
			const next = stack.pop()!;
			if (next === id) cyclic = true;
			else if (!seen.has(next)) {
				seen.add(next);
				stack.push(...(dependencies.get(next) || []));
			}
		}
		if (cyclic) issues.push({ fieldId: id, section: "conditions", message: m.conditionCircular });
	}

	return issues;
}
