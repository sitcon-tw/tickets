import { getTranslations } from "@/i18n/helpers";
import { useLocale } from "next-intl";
import { ChangeEvent, useEffect, useRef, useState } from "react";
import MarkdownContent, { InlineMarkdown } from "@/components/MarkdownContent";
import FieldError from "./FieldError";
import { styled } from "styled-components";
import { Input } from "../ui/input";

export type CheckboxOption = string | { value: string; label: string };

type MultiCheckboxProps = {
	label: string;
	name: string;
	options: CheckboxOption[];
	values?: string[];
	onValueChange?: (values: string[]) => void;
	enableOther?: boolean;
	otherPlaceholder?: string;
	description?: string;
	error?: string;
	disabled?: boolean;
};

const StyledWrapper = styled.fieldset`
	border: none;
	padding: 0;
	margin: 0;

	.legend {
		display: block;
		margin-bottom: 0.5rem;
		font-weight: bold;
		color: rgb(17 24 39);
	}

	:is(.dark, .dark *) & .legend {
		color: rgb(243 244 246);
	}

	.other-input-wrapper {
		margin-top: 0.5rem;
		margin-left: calc(1.25em + 0.5rem);
	}
`;

const HiddenCheckbox = styled.input.attrs({ type: "checkbox" })`
	position: absolute;
	opacity: 0;
	width: 0;
	height: 0;
	pointer-events: none;
`;

const StyledLabel = styled.label`
	display: flex;
	align-items: center;
	cursor: pointer;
	user-select: none;
	color: rgb(17 24 39);

	:is(.dark, .dark *) & {
		color: rgb(243 244 246);
	}

	svg {
		overflow: visible;
		margin-right: 0.5rem;
		flex-shrink: 0;
		width: 1.25em;
		height: 1.25em;
	}

	.path {
		fill: none;
		stroke: rgb(156 163 175);
		stroke-width: 6;
		stroke-linecap: round;
		stroke-linejoin: round;
		transition:
			stroke-dasharray 0.5s ease,
			stroke-dashoffset 0.5s ease;
		stroke-dasharray: 241 9999999;
		stroke-dashoffset: 0;
	}

	:is(.dark, .dark *) & .path {
		stroke: rgb(156 163 175);
	}

	${HiddenCheckbox}:focus-visible ~ svg .path {
		stroke: rgb(59 130 246);
	}

	${HiddenCheckbox}:checked ~ svg .path {
		stroke-dasharray: 70.5096664428711 9999999;
		stroke-dashoffset: -262.2723388671875;
		stroke: rgb(55 65 81);
	}

	&:not(:has(${HiddenCheckbox}:disabled)):hover .path {
		stroke: rgb(107 114 128);
	}

	:is(.dark, .dark *) &:not(:has(${HiddenCheckbox}:disabled)):hover .path {
		stroke: rgb(209 213 219);
	}

	/* Also matches while an ancestor fieldset is disabled */
	&:has(${HiddenCheckbox}:disabled) {
		cursor: not-allowed;
		opacity: 0.5;
	}

	:is(.dark, .dark *) & ${HiddenCheckbox}:checked ~ svg .path {
		stroke: rgb(229 231 235);
	}
`;

const EMPTY_VALUES: string[] = [];

const getOptionValue = (option: CheckboxOption) => (typeof option === "object" && option !== null && "value" in option ? option.value : option);

const CheckboxMark = () => (
	<svg viewBox="0 0 64 64">
		<path
			d="M 0 16 V 56 A 8 8 90 0 0 8 64 H 56 A 8 8 90 0 0 64 56 V 8 A 8 8 90 0 0 56 0 H 8 A 8 8 90 0 0 0 8 V 16 L 32 48 L 64 16 V 8 A 8 8 90 0 0 56 0 H 8 A 8 8 90 0 0 0 8 V 56 A 8 8 90 0 0 8 64 H 56 A 8 8 90 0 0 64 56 V 16"
			pathLength="575.0541381835938"
			className="path"
		/>
	</svg>
);

export default function MultiCheckbox({ label, name, options, values = EMPTY_VALUES, onValueChange, enableOther = false, otherPlaceholder = "", description, error, disabled }: MultiCheckboxProps) {
	const locale = useLocale();
	const errorId = `${name}-error`;
	const otherInputRef = useRef<HTMLInputElement>(null);

	const t = getTranslations(locale, {
		other: {
			"zh-Hant": "其他",
			en: "Other"
		}
	});

	// The "Other" answer is stored as a plain string in `values`: the one that is not a predefined option.
	const optionValues = options.map(getOptionValue);
	const otherValue = enableOther ? values.find(v => !optionValues.includes(v)) : undefined;

	// "Other" must stay checked while its text is still empty, so the checked state cannot be derived from the values alone.
	const [otherActive, setOtherActive] = useState(false);
	const [lastOtherText, setLastOtherText] = useState(otherValue ?? "");
	const otherChecked = enableOther && (otherActive || otherValue !== undefined);
	const otherText = otherValue ?? lastOtherText;

	useEffect(() => {
		if (otherActive) otherInputRef.current?.focus();
	}, [otherActive]);

	/** Replaces the current "Other" answer (if any) with `text`, keeping its position; blank text removes it. */
	const withOtherText = (text: string) => {
		const keep = text.trim() !== "";
		const next = otherValue === undefined ? (keep ? [...values, text] : values) : values.flatMap(v => (v === otherValue ? (keep ? [text] : []) : [v]));
		return [...new Set(next)];
	};

	const handleCheckedChange = (optionValue: string, checked: boolean) => {
		if (!onValueChange) return;

		if (checked) {
			onValueChange([...values, optionValue]);
		} else {
			onValueChange(values.filter(v => v !== optionValue));
		}
	};

	const handleOtherCheckedChange = (checked: boolean) => {
		setOtherActive(checked);
		if (!checked && otherValue !== undefined) setLastOtherText(otherValue);
		// Re-checking restores the previous text; unchecking drops it from the answer but remembers it.
		onValueChange?.(checked ? withOtherText(lastOtherText) : withOtherText(""));
	};

	const changeOtherText = (e: ChangeEvent<HTMLInputElement>) => {
		setLastOtherText(e.target.value);
		onValueChange?.(withOtherText(e.target.value));
	};

	return (
		<StyledWrapper aria-describedby={error ? errorId : undefined} disabled={disabled}>
			<legend className="legend">
				<InlineMarkdown content={label} />
			</legend>
			{description && (
				<div className="text-sm text-gray-600 dark:text-gray-400 mb-2">
					<MarkdownContent content={description} className="text-sm" />
				</div>
			)}
			<div className={`grid gap-3 ${options.length > 10 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}>
				{options.map(option => {
					const optionValue = getOptionValue(option);
					const optionLabel = typeof option === "object" && option !== null && "label" in option ? option.label : option;
					const optionId = `${name}-${optionValue}`;
					const isChecked = values.includes(optionValue);

					return (
						<StyledLabel key={optionId} htmlFor={optionId}>
							<HiddenCheckbox id={optionId} name={name} aria-invalid={error ? true : undefined} checked={isChecked} onChange={e => handleCheckedChange(optionValue, e.target.checked)} />
							<CheckboxMark />
							{optionLabel}
						</StyledLabel>
					);
				})}
				{enableOther && (
					<div>
						<StyledLabel htmlFor={`${name}-other`}>
							<HiddenCheckbox id={`${name}-other`} name={name} aria-invalid={error ? true : undefined} checked={otherChecked} onChange={e => handleOtherCheckedChange(e.target.checked)} />
							<CheckboxMark />
							{t.other}
						</StyledLabel>
						{otherChecked && (
							<div className="other-input-wrapper">
								<Input
									ref={otherInputRef}
									type="text"
									aria-label={`${label} (${t.other})`}
									placeholder={otherPlaceholder}
									value={otherText}
									onChange={changeOtherText}
									aria-invalid={error ? true : undefined}
									disabled={disabled}
								/>
							</div>
						)}
					</div>
				)}
			</div>
			<FieldError id={errorId} message={error} />
		</StyledWrapper>
	);
}
