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
	// TODO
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
	// TODO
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
	// TODO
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
	// TODO
};

export const UiRowHeading = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly title: string;
		readonly actions?: C | undefined;
	},
) =>
	{
	// TODO
};

export const UiRowList = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly ariaLabel?: string | undefined;
		readonly children?: C | undefined;
	},
) => {
	// TODO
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
	{
	// TODO
};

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
	{
	// TODO
};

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
	{
	// TODO
};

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
	{
	// TODO
};

export const UiRowNote = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly children?: C | undefined;
	},
) => {
	// TODO
};

export const UiSeparator = <Msg>(
	h: Html.H<Msg>,
	options?: {
		readonly orientation?: "horizontal" | "vertical" | undefined;
		readonly decorative?: boolean | undefined;
	},
) => {
	// TODO
};

export const UiBadge = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly tone?: UiTone | undefined;
		readonly children?: C | undefined;
	},
) => {
	// TODO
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
	{
	// TODO
};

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
	{
	// TODO
};

export const UiErrorLine = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly message: string;
		readonly detail?: string | undefined;
		readonly retryLabel?: string | undefined;
		readonly onRetry?: NoInfer<Msg> | undefined;
	},
) =>
	{
	// TODO
};

export const UiNotAvailable = <Msg, A extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly title: string;
		readonly description?: string | undefined;
		readonly actions?: A | undefined;
	},
) =>
	{
	// TODO
};

export const UiEmptyState = <Msg, A extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly title: string;
		readonly description?: string | undefined;
		readonly actions?: A | undefined;
	},
) =>
	{
	// TODO
};
