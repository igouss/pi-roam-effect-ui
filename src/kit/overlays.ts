import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { UiButton, UiIconButton, type UiMenuItem } from "./controls.ts";

export const UiDialog = <Msg, C extends View.Children<Msg> = [], F extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly open: boolean;
		readonly title: string;
		readonly onClose: NoInfer<Msg>;
		readonly description?: string | undefined;
		readonly closeLabel?: string | undefined;
		readonly size?: "sm" | "md" | "lg" | undefined;
		readonly modal?: boolean | undefined;
		readonly id?: string | undefined;
		readonly children?: C | undefined;
		readonly footer?: F | undefined;
	},
) => {
	// TODO
};

export const UiDrawer = <Msg, C extends View.Children<Msg> = [], F extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly open: boolean;
		readonly title: string;
		readonly onClose: NoInfer<Msg>;
		readonly side?: "right" | "left" | "bottom" | undefined;
		readonly description?: string | undefined;
		readonly closeLabel?: string | undefined;
		readonly modal?: boolean | undefined;
		readonly id?: string | undefined;
		readonly children?: C | undefined;
		readonly footer?: F | undefined;
	},
) => {
	// TODO
};

export const UiConfirmSheet = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly open: boolean;
		readonly title: string;
		readonly confirmLabel: string;
		readonly cancelLabel: string;
		readonly onConfirm: NoInfer<Msg>;
		readonly onCancel: NoInfer<Msg>;
		readonly description?: string | undefined;
		readonly danger?: boolean | undefined;
		readonly pending?: boolean | undefined;
		readonly id?: string | undefined;
	},
) =>
	{
	// TODO
};

export const UiPopover = <Msg, C extends View.Children<Msg> = []>(
	h: Html.H<Msg>,
	options: {
		readonly open: boolean;
		readonly onClose: NoInfer<Msg>;
		readonly mode?: "auto" | "manual" | undefined;
		readonly sourceId?: string | undefined;
		readonly ariaLabel?: string | undefined;
		readonly id?: string | undefined;
		readonly onToggle?: ((event: Html.PopoverTogglePayload) => NoInfer<Msg> | undefined) | undefined;
		readonly children?: C | undefined;
	},
) => {
	// TODO
};

export const UiConfirmPopover = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly open: boolean;
		readonly title: string;
		readonly confirmLabel: string;
		readonly cancelLabel: string;
		readonly onConfirm: NoInfer<Msg>;
		readonly onCancel: NoInfer<Msg>;
		readonly description?: string | undefined;
		readonly danger?: boolean | undefined;
		readonly pending?: boolean | undefined;
		readonly sourceId?: string | undefined;
		readonly id?: string | undefined;
		readonly onToggle?: ((event: Html.PopoverTogglePayload) => NoInfer<Msg> | undefined) | undefined;
	},
) =>
	{
	// TODO
};

export const UiMenu = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly open: boolean;
		readonly items: ReadonlyArray<UiMenuItem<Msg>>;
		readonly onClose: NoInfer<Msg>;
		readonly mode?: "auto" | "manual" | undefined;
		readonly sourceId?: string | undefined;
		readonly ariaLabel?: string | undefined;
		readonly id?: string | undefined;
		readonly highlightedValue?: string | null | undefined;
		readonly onHighlight?: ((value: string) => NoInfer<Msg> | undefined) | undefined;
		readonly onToggle?: ((event: Html.PopoverTogglePayload) => NoInfer<Msg> | undefined) | undefined;
	},
) => {
	// TODO
};
