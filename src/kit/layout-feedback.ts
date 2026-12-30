import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Separator } from "effect/ui/kit/Separator";
import { Switch } from "effect/ui/kit/Switch";
import { WorkingMarkMount } from "../web/pi-ui.ts";
import { applyDataAttrs, UiButton, type UiDataAttrs, type UiGap, type UiNoticeTone, type UiTone } from "./controls.ts";

export const UiStack = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly gap?: UiGap | undefined;
		readonly data?: UiDataAttrs | undefined;
		readonly children?: C | undefined;
	},
) => {
	const el = applyDataAttrs(h.div.class("eui-stack").attr("data-gap", options.gap ?? "sm"), options.data);
	return options.children ? el.children(options.children) : el;
};

export const UiRow = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly gap?: UiGap | undefined;
		readonly wrap?: boolean | undefined;
		readonly align?: "start" | "center" | "end" | "stretch" | undefined;
		readonly justify?: "start" | "center" | "end" | "between" | undefined;
		readonly data?: UiDataAttrs | undefined;
		readonly children?: C | undefined;
	},
) => {
	const el = applyDataAttrs(
		h.div.class("eui-row").attrs({
			"data-gap": options.gap ?? "sm",
			"data-wrap": options.wrap ? "" : undefined,
			"data-align": options.align,
			"data-justify": options.justify,
		}),
		options.data,
	);
	return options.children ? el.children(options.children) : el;
};

export const UiCard = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		/** Marks the card content as selectable (`data-selectable`, FR-10.1). */
		readonly selectable?: boolean | undefined;
		readonly tone?: "default" | "muted" | undefined;
		readonly data?: UiDataAttrs | undefined;
		readonly children?: C | undefined;
	},
) => {
	const el = applyDataAttrs(
		h.section.class("eui-card").attrs({
			"data-selectable": options.selectable ? "" : undefined,
			"data-tone": options.tone,
		}),
		options.data,
	);
	return options.children ? el.children(options.children) : el;
};

export const UiTitleRow = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly title: string;
		readonly description?: string | undefined;
		readonly headingLevel?: 1 | 2 | 3 | 4 | 5 | 6 | undefined;
		readonly actions?: C | undefined;
	},
) => {
	const level = options.headingLevel ?? 2;
	const headingTag =
		level === 1 ? h.h1 : level === 2 ? h.h2 : level === 3 ? h.h3 : level === 4 ? h.h4 : level === 5 ? h.h5 : h.h6;
	return h.div
		.class("eui-title-row")
		.children(
			h.div
				.class("eui-title-row-text")
				.children(
					headingTag.class("eui-title-row-heading").children(options.title),
					options.description ? h.p.class("eui-title-row-description").children(options.description) : null,
				),
			options.actions ? h.div.class("eui-row").children(options.actions) : null,
		);
};

export const UiRowHeading = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly title: string;
		readonly actions?: C | undefined;
	},
) =>
	h.div
		.class("eui-row-heading")
		.children(h.span(options.title), options.actions ? h.div.class("eui-row").children(options.actions) : null);

export const UiRowList = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly ariaLabel?: string | undefined;
		readonly children?: C | undefined;
	},
) => {
	const el = h.div.class("eui-row-list").attrs({
		role: options.ariaLabel ? "list" : undefined,
		"aria-label": options.ariaLabel,
	});
	return options.children ? el.children(options.children) : el;
};

export const UiCheckRow = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly label: string;
		readonly checked: boolean;
		readonly onToggle: (checked: boolean) => NoInfer<Msg> | undefined;
		readonly description?: string | undefined;
		readonly disabled?: boolean | undefined;
		readonly id?: string | undefined;
		readonly name?: string | undefined;
		readonly value?: string | undefined;
	},
) =>
	h.label
		.class("eui-check-row")
		.attr("data-disabled", options.disabled ? "" : undefined)
		.children(
			h.div
				.class("eui-row-main")
				.children(
					h.span.class("eui-row-label").children(options.label),
					options.description ? h.span.class("eui-row-description").children(options.description) : null,
				),
			h.input
				.class("eui-checkbox")
				.checked(options.checked)
				.disabled(options.disabled === true)
				.attrs({
					id: options.id,
					name: options.name,
					value: options.value,
					type: "checkbox",
					"data-checked": options.checked ? "" : undefined,
					"data-unchecked": options.checked ? undefined : "",
					"data-disabled": options.disabled ? "" : undefined,
				})
				.on("change", ({ checked }) => options.onToggle(checked)),
		);

export const UiSwitchRow = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly label: string;
		readonly checked: boolean;
		readonly onToggle: (checked: boolean) => NoInfer<Msg> | undefined;
		readonly description?: string | undefined;
		readonly disabled?: boolean | undefined;
		readonly readOnly?: boolean | undefined;
		readonly required?: boolean | undefined;
		readonly name?: string | undefined;
		readonly value?: string | undefined;
	},
) =>
	Switch(h, {
		props: {
			checked: options.checked,
			disabled: options.disabled,
			readOnly: options.readOnly,
			required: options.required,
			name: options.name,
			value: options.value,
		},
		onToggle: ({ checked }) => options.onToggle(checked),
		view: (parts) =>
			h.label
				.class("eui-switch-row")
				.attr("data-disabled", options.disabled ? "" : undefined)
				.children(
					h.div
						.class("eui-row-main")
						.children(
							h.span.class("eui-row-label").children(options.label),
							options.description ? h.span.class("eui-row-description").children(options.description) : null,
						),
					parts.root(h.button.class("eui-switch")).children(parts.thumb(h.span.class("eui-switch-thumb"))),
				),
	});

export const UiPickRow = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly label: string;
		readonly selected?: boolean | undefined;
		readonly onSelect: NoInfer<Msg>;
		readonly description?: string | undefined;
		readonly disabled?: boolean | undefined;
		readonly trailing?: C | undefined;
	},
) =>
	h.button
		.class("eui-pick-row")
		.attr("type", "button")
		.attr("aria-pressed", options.selected ? "true" : "false")
		.attr("data-selected", options.selected ? "" : undefined)
		.attr("data-disabled", options.disabled ? "" : undefined)
		.disabled(options.disabled === true)
		.on("click", options.onSelect)
		.children(
			h.div
				.class("eui-row-main")
				.children(
					h.span.class("eui-row-label").children(options.label),
					options.description ? h.span.class("eui-row-description").children(options.description) : null,
				),
			options.trailing ?? null,
		);

export const UiValueRow = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly label: string;
		readonly value: string;
		readonly description?: string | undefined;
		readonly selectable?: boolean | undefined;
		readonly trailing?: C | undefined;
	},
) =>
	h.div.class("eui-value-row").children(
		h.div
			.class("eui-row-main")
			.children(
				h.span.class("eui-row-label").children(options.label),
				options.description ? h.span.class("eui-row-description").children(options.description) : null,
			),
		h.span
			.class("eui-row-value")
			.attr("data-selectable", options.selectable ? "" : undefined)
			.children(options.value),
		options.trailing ?? null,
	);

export const UiRowNote = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly children?: C | undefined;
	},
) => {
	const el = h.p.class("eui-row-note");
	return options.children ? el.children(options.children) : el;
};

export const UiSeparator = <Msg>(
	h: Html.H<Msg>,
	options?: {
		readonly orientation?: "horizontal" | "vertical" | undefined;
		readonly decorative?: boolean | undefined;
	},
) => {
	const sep = Separator(h, {
		props: { orientation: options?.orientation ?? "horizontal" },
	}).class("eui-separator");
	return options?.decorative ? sep.attr("role", "none") : sep;
};

export const UiBadge = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly tone?: UiTone | undefined;
		readonly children?: C | undefined;
	},
) => {
	const el = h.span.class("eui-badge").attr("data-tone", options.tone ?? "neutral");
	return options.children ? el.children(options.children) : el;
};

export const UiNotice = <Msg, C extends View.Children<Msg> = [], A extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly tone?: UiNoticeTone | undefined;
		readonly title?: string | undefined;
		readonly children?: C | undefined;
		readonly actions?: A | undefined;
	},
) =>
	h.div
		.class("eui-notice")
		.attrs({
			role: options.tone === "negative" ? "alert" : "status",
			"data-tone": options.tone ?? "info",
		})
		.children(
			h.div
				.class("eui-stack")
				.attrs({ "data-gap": "xs" })
				.children(
					options.title ? h.div.class("eui-notice-title").children(options.title) : null,
					options.children ?? null,
				),
			options.actions ? h.div.class("eui-row").children(options.actions) : null,
		);

/**
 * Loading status pairing Pi Roam's `WorkingMark` portal (with pure-CSS
 * 6-dot braille fallback) and a translated status label (FR-8.4, FR-10.3).
 */
export const UiLoadingStatus = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly key: string;
		readonly label: string;
		readonly compact?: boolean | undefined;
	},
) =>
	h.div
		.class("eui-loading-status")
		.attrs({
			role: "status",
			"aria-live": "polite",
			"data-compact": options.compact ? "" : undefined,
		})
		.children(
			h.span
				.class("eui-working-mark-slot")
				.attr("aria-hidden", "true")
				.onMount(WorkingMarkMount({ working: true }))
				.children(h.span.class("eui-working-mark-fallback")),
			h.span(options.label),
		);

export const UiErrorLine = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly message: string;
		readonly detail?: string | undefined;
		readonly retryLabel?: string | undefined;
		readonly onRetry?: NoInfer<Msg> | undefined;
	},
) =>
	h.div
		.class("eui-error-line")
		.attr("role", "alert")
		.children(
			h.div
				.class("eui-stack")
				.attr("data-gap", "xs")
				.children(
					h.span(options.message),
					options.detail
						? h.span.class("eui-error-line-detail").attr("data-selectable", "").children(options.detail)
						: null,
				),
			options.retryLabel && options.onRetry !== undefined
				? UiButton(h, {
						hierarchy: "ghost",
						size: "sm",
						onPress: options.onRetry,
						children: [options.retryLabel],
					})
				: null,
		);

export const UiNotAvailable = <Msg, A extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly title: string;
		readonly description?: string | undefined;
		readonly actions?: A | undefined;
	},
) =>
	h.div
		.class("eui-not-available")
		.children(
			h.p.class("eui-not-available-title").children(options.title),
			options.description ? h.p.class("eui-not-available-description").children(options.description) : null,
			options.actions ? h.div.class("eui-row").children(options.actions) : null,
		);

export const UiEmptyState = <Msg, A extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly title: string;
		readonly description?: string | undefined;
		readonly actions?: A | undefined;
	},
) =>
	h.div
		.class("eui-empty-state")
		.children(
			h.p.class("eui-empty-state-title").children(options.title),
			options.description ? h.p.class("eui-empty-state-description").children(options.description) : null,
			options.actions ? h.div.class("eui-row").children(options.actions) : null,
		);
