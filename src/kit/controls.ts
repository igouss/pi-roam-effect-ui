import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit/Button";
import { Input } from "effect/ui/kit/Input";

export type UiButtonHierarchy = "primary" | "secondary" | "ghost" | "danger";
export type UiButtonSize = "sm" | "md" | "lg";
export type UiGap = "xs" | "sm" | "md" | "lg";
export type UiTone = "neutral" | "info" | "positive" | "warning" | "negative";
export type UiNoticeTone = "info" | "positive" | "warning" | "negative";
export type UiDataAttrs = Readonly<Record<`data-${string}`, string | undefined>>;

export interface UiSelectOption {
	readonly value: string;
	readonly label: string;
	readonly disabled?: boolean | undefined;
}

export interface UiMenuItem<Msg> {
	readonly value: string;
	readonly label: string;
	readonly onSelect: Msg;
	readonly disabled?: boolean | undefined;
	readonly danger?: boolean | undefined;
}

export const applyDataAttrs = <
	B extends {
		attrs(attributes: Readonly<Record<string, string | undefined>>): B;
	},
>(
	builder: B,
	data: UiDataAttrs | undefined,
): B => (data ? builder.attrs(data) : builder);

export const UiButton = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly hierarchy?: UiButtonHierarchy | undefined;
		readonly size?: UiButtonSize | undefined;
		readonly pending?: boolean | undefined;
		readonly disabled?: boolean | undefined;
		readonly focusableWhenDisabled?: boolean | undefined;
		readonly type?: "button" | "submit" | "reset" | undefined;
		readonly ariaLabel?: string | undefined;
		readonly title?: string | undefined;
		readonly id?: string | undefined;
		readonly onPress?: NoInfer<Msg> | undefined;
		readonly data?: UiDataAttrs | undefined;
		readonly children?: C | undefined;
	},
) => {
	const disabled = options.disabled === true || options.pending === true;
	const button = Button(h, {
		props: {
			disabled,
			focusableWhenDisabled: options.focusableWhenDisabled ?? options.pending === true,
			type: options.type ?? "button",
		},
		onPress: options.onPress,
	})
		.class("eui-btn")
		.attrs({
			id: options.id,
			title: options.title,
			"aria-label": options.ariaLabel,
			"aria-busy": options.pending ? "true" : undefined,
			"data-hierarchy": options.hierarchy ?? "secondary",
			"data-size": options.size ?? "md",
			"data-pending": options.pending ? "" : undefined,
		});
	const withData = applyDataAttrs(button, options.data);
	return options.children ? withData.children(options.children) : withData;
};

export const UiIconButton = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		/** Required translated accessible label for icon-only buttons. */
		readonly ariaLabel: string;
		readonly hierarchy?: UiButtonHierarchy | undefined;
		readonly size?: UiButtonSize | undefined;
		readonly pending?: boolean | undefined;
		readonly disabled?: boolean | undefined;
		readonly focusableWhenDisabled?: boolean | undefined;
		readonly type?: "button" | "submit" | "reset" | undefined;
		readonly title?: string | undefined;
		readonly id?: string | undefined;
		readonly onPress?: NoInfer<Msg> | undefined;
		readonly data?: UiDataAttrs | undefined;
		readonly children?: C | undefined;
	},
) => {
	const disabled = options.disabled === true || options.pending === true;
	const button = Button(h, {
		props: {
			disabled,
			focusableWhenDisabled: options.focusableWhenDisabled ?? options.pending === true,
			type: options.type ?? "button",
		},
		onPress: options.onPress,
	})
		.class("eui-icon-btn")
		.attrs({
			id: options.id,
			title: options.title ?? options.ariaLabel,
			"aria-label": options.ariaLabel,
			"aria-busy": options.pending ? "true" : undefined,
			"data-hierarchy": options.hierarchy ?? "ghost",
			"data-size": options.size ?? "md",
			"data-pending": options.pending ? "" : undefined,
		});
	const withData = applyDataAttrs(button, options.data);
	return options.children ? withData.children(options.children) : withData;
};

export const UiTextInput = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly value: string;
		readonly onChange?: ((value: string) => NoInfer<Msg> | undefined) | undefined;
		readonly id?: string | undefined;
		readonly name?: string | undefined;
		readonly type?: string | undefined;
		readonly placeholder?: string | undefined;
		readonly disabled?: boolean | undefined;
		readonly readOnly?: boolean | undefined;
		readonly required?: boolean | undefined;
		readonly invalid?: boolean | undefined;
		readonly autoFocus?: boolean | undefined;
		readonly ariaLabel?: string | undefined;
		readonly ariaDescribedBy?: string | undefined;
		readonly onKeyDown?: ((event: Html.KeyPayload) => NoInfer<Msg> | undefined) | undefined;
	},
) => {
	const input = Input(h, {
		props: {
			value: options.value,
			disabled: options.disabled,
		},
		onUpdate: options.onChange ? ({ value }) => options.onChange?.(value) : undefined,
	})
		.class("eui-input")
		.attrs({
			id: options.id,
			name: options.name,
			type: options.type ?? "text",
			placeholder: options.placeholder,
			readonly: options.readOnly ? "" : undefined,
			required: options.required ? "" : undefined,
			autofocus: options.autoFocus ? "" : undefined,
			"aria-label": options.ariaLabel,
			"aria-describedby": options.ariaDescribedBy,
			"aria-invalid": options.invalid ? "true" : undefined,
		});
	return options.onKeyDown ? input.on("keydown", options.onKeyDown, { preventDefault: true }) : input;
};

export const UiTextArea = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly value: string;
		readonly onChange?: ((value: string) => NoInfer<Msg> | undefined) | undefined;
		readonly id?: string | undefined;
		readonly name?: string | undefined;
		readonly placeholder?: string | undefined;
		readonly rows?: number | undefined;
		readonly disabled?: boolean | undefined;
		readonly readOnly?: boolean | undefined;
		readonly required?: boolean | undefined;
		readonly invalid?: boolean | undefined;
		readonly autoFocus?: boolean | undefined;
		readonly ariaLabel?: string | undefined;
		readonly ariaDescribedBy?: string | undefined;
	},
) => {
	const textarea = h.textarea
		.class("eui-textarea")
		.value(options.value)
		.disabled(options.disabled === true)
		.attrs({
			id: options.id,
			name: options.name,
			placeholder: options.placeholder,
			rows: options.rows !== undefined ? String(options.rows) : undefined,
			readonly: options.readOnly ? "" : undefined,
			required: options.required ? "" : undefined,
			autofocus: options.autoFocus ? "" : undefined,
			"aria-label": options.ariaLabel,
			"aria-describedby": options.ariaDescribedBy,
			"aria-invalid": options.invalid ? "true" : undefined,
			"data-disabled": options.disabled ? "" : undefined,
		});
	return options.onChange ? textarea.on("input", ({ value }) => options.onChange?.(value)) : textarea;
};

export const UiSelect = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly value: string;
		readonly options: ReadonlyArray<UiSelectOption>;
		readonly onChange?: ((value: string) => NoInfer<Msg> | undefined) | undefined;
		readonly id?: string | undefined;
		readonly name?: string | undefined;
		readonly disabled?: boolean | undefined;
		readonly required?: boolean | undefined;
		readonly invalid?: boolean | undefined;
		readonly ariaLabel?: string | undefined;
		readonly ariaDescribedBy?: string | undefined;
	},
) => {
	const select = h.select
		.class("eui-select")
		.value(options.value)
		.disabled(options.disabled === true)
		.attrs({
			id: options.id,
			name: options.name,
			required: options.required ? "" : undefined,
			"aria-label": options.ariaLabel,
			"aria-describedby": options.ariaDescribedBy,
			"aria-invalid": options.invalid ? "true" : undefined,
			"data-disabled": options.disabled ? "" : undefined,
		})
		.children(
			options.options.map((opt) =>
				h.option
					.key(opt.value)
					.attr("value", opt.value)
					.selected(opt.value === options.value)
					.disabled(opt.disabled === true)
					.children(opt.label),
			),
		);
	return options.onChange ? select.on("change", ({ value }) => options.onChange?.(value)) : select;
};

export const UiSearchField = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly value: string;
		readonly onChange: (value: string) => NoInfer<Msg> | undefined;
		/** Required translated label for the clear button. */
		readonly clearLabel: string;
		readonly onClear?: NoInfer<Msg> | undefined;
		readonly id?: string | undefined;
		readonly name?: string | undefined;
		readonly placeholder?: string | undefined;
		readonly ariaLabel?: string | undefined;
		readonly disabled?: boolean | undefined;
		/** Defaults to `false` to avoid stealing focus on pane open (FR-10.3). */
		readonly autoFocus?: boolean | undefined;
	},
) => {
	const clear = (): Msg | undefined => (options.onClear !== undefined ? options.onClear : options.onChange(""));
	return h.div.class("eui-search").children(
		Input(h, {
			props: {
				value: options.value,
				disabled: options.disabled,
			},
			onUpdate: ({ value }) => options.onChange(value),
		})
			.class("eui-search-input")
			.attrs({
				id: options.id,
				name: options.name,
				type: "search",
				placeholder: options.placeholder,
				autofocus: options.autoFocus === true ? "" : undefined,
				"aria-label": options.ariaLabel ?? options.placeholder,
			})
			.on(
				"keydown",
				({ key, composing }) => (key === "Escape" && !composing && options.value.length > 0 ? clear() : undefined),
				{ preventDefault: true },
			),
		options.value.length > 0
			? h.button
					.class("eui-icon-btn", "eui-search-clear")
					.attrs({
						type: "button",
						"aria-label": options.clearLabel,
						title: options.clearLabel,
						"data-hierarchy": "ghost",
						"data-size": "sm",
					})
					.disabled(options.disabled === true)
					.on("click", () => clear())
					.children("\u00d7")
			: null,
	);
};

export const UiField = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly label: string;
		readonly id?: string | undefined;
		readonly description?: string | undefined;
		readonly error?: string | undefined;
		readonly required?: boolean | undefined;
		readonly disabled?: boolean | undefined;
		readonly children?: C | undefined;
	},
) => {
	const label = h.label
		.class("eui-field-label")
		.attr("for", options.id)
		.children(
			options.label,
			options.required ? h.span.class("eui-field-required").attr("aria-hidden", "true").children("*") : null,
		);
	return h.div
		.class("eui-field")
		.attr("data-disabled", options.disabled ? "" : undefined)
		.children(
			label,
			options.children ?? null,
			options.description
				? h.div
						.class("eui-field-description")
						.attr("id", options.id ? `${options.id}-description` : undefined)
						.children(options.description)
				: null,
			options.error
				? h.div
						.class("eui-field-error")
						.attrs({
							id: options.id ? `${options.id}-error` : undefined,
							role: "alert",
						})
						.children(options.error)
				: null,
		);
};
