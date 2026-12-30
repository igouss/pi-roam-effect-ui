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
	const dialog = h.dialog
		.class("eui-dialog")
		.attrs({
			id: options.id,
			"data-size": options.size ?? "md",
			"data-open": options.open ? "" : undefined,
			"data-closed": options.open ? undefined : "",
			"aria-label": options.title,
		})
		.on("cancel", options.onClose, { preventDefault: true })
		.on("keydown", ({ key, composing }) => (key === "Escape" && !composing ? options.onClose : undefined), {
			preventDefault: true,
		});
	const layered = options.modal === false ? dialog.open(options.open) : dialog.modal(options.open);
	return layered.children(
		h.div.class("eui-dialog-header").children(
			h.div
				.class("eui-title-row-text")
				.children(
					h.h2.class("eui-dialog-title").children(options.title),
					options.description ? h.p.class("eui-dialog-description").children(options.description) : null,
				),
			options.closeLabel
				? UiIconButton(h, {
						ariaLabel: options.closeLabel,
						hierarchy: "ghost",
						size: "sm",
						onPress: options.onClose,
						children: ["\u00d7"],
					})
				: null,
		),
		options.children ? h.div.class("eui-dialog-body").children(options.children) : null,
		options.footer ? h.div.class("eui-dialog-footer").children(options.footer) : null,
	);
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
	const drawer = h.dialog
		.class("eui-drawer")
		.attrs({
			id: options.id,
			"data-side": options.side ?? "right",
			"data-open": options.open ? "" : undefined,
			"data-closed": options.open ? undefined : "",
			"aria-label": options.title,
		})
		.on("cancel", options.onClose, { preventDefault: true })
		.on("keydown", ({ key, composing }) => (key === "Escape" && !composing ? options.onClose : undefined), {
			preventDefault: true,
		});
	const layered = options.modal === false ? drawer.open(options.open) : drawer.modal(options.open);
	return layered.children(
		h.div.class("eui-drawer-header").children(
			h.div
				.class("eui-title-row-text")
				.children(
					h.h2.class("eui-drawer-title").children(options.title),
					options.description ? h.p.class("eui-drawer-description").children(options.description) : null,
				),
			options.closeLabel
				? UiIconButton(h, {
						ariaLabel: options.closeLabel,
						hierarchy: "ghost",
						size: "sm",
						onPress: options.onClose,
						children: ["\u00d7"],
					})
				: null,
		),
		options.children ? h.div.class("eui-drawer-body").children(options.children) : null,
		options.footer ? h.div.class("eui-drawer-footer").children(options.footer) : null,
	);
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
	UiDialog(h, {
		open: options.open,
		title: options.title,
		description: options.description,
		onClose: options.onCancel,
		size: "sm",
		id: options.id,
		footer: [
			UiButton(h, {
				hierarchy: "ghost",
				disabled: options.pending,
				onPress: options.onCancel,
				children: [options.cancelLabel],
			}),
			UiButton(h, {
				hierarchy: options.danger ? "danger" : "primary",
				pending: options.pending,
				onPress: options.onConfirm,
				children: [options.confirmLabel],
			}),
		],
	});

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
	const popover = h.div
		.class("eui-popover")
		.popover(options.mode ?? "auto", options.open, options.sourceId ? { source: options.sourceId } : undefined)
		.attrs({
			id: options.id,
			"aria-label": options.ariaLabel,
			"data-open": options.open ? "" : undefined,
			"data-closed": options.open ? undefined : "",
		})
		.on("keydown", ({ key, composing }) => (key === "Escape" && !composing ? options.onClose : undefined), {
			preventDefault: true,
		});
	const withToggle = options.onToggle ? popover.on("toggle", options.onToggle) : popover;
	return options.children ? withToggle.children(options.children) : withToggle;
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
	UiPopover(h, {
		open: options.open,
		onClose: options.onCancel,
		sourceId: options.sourceId,
		ariaLabel: options.title,
		id: options.id,
		onToggle: options.onToggle,
		children: [
			h.div
				.class("eui-stack")
				.attr("data-gap", "xs")
				.children(
					h.div.class("eui-row-label").children(options.title),
					options.description ? h.div.class("eui-row-description").children(options.description) : null,
					h.div
						.class("eui-row")
						.attrs({ "data-gap": "xs", "data-justify": "end" })
						.children(
							UiButton(h, {
								hierarchy: "ghost",
								size: "sm",
								disabled: options.pending,
								onPress: options.onCancel,
								children: [options.cancelLabel],
							}),
							UiButton(h, {
								hierarchy: options.danger ? "danger" : "primary",
								size: "sm",
								pending: options.pending,
								onPress: options.onConfirm,
								children: [options.confirmLabel],
							}),
						),
				),
		],
	});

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
	const enabledItems = options.items.filter((item) => !item.disabled);
	const handleKeyDown = (event: Html.KeyPayload): Msg | undefined => {
		if (event.composing) {
			return undefined;
		}
		if (event.key === "Escape") {
			return options.onClose;
		}
		if (enabledItems.length === 0 || !options.onHighlight) {
			return undefined;
		}
		const currentIndex = enabledItems.findIndex((item) => item.value === options.highlightedValue);
		if (event.key === "ArrowDown") {
			const next = enabledItems[(currentIndex + 1) % enabledItems.length];
			return next ? options.onHighlight(next.value) : undefined;
		}
		if (event.key === "ArrowUp") {
			const prev = enabledItems[(currentIndex - 1 + enabledItems.length) % enabledItems.length];
			return prev ? options.onHighlight(prev.value) : undefined;
		}
		if (event.key === "Home") {
			const first = enabledItems[0];
			return first ? options.onHighlight(first.value) : undefined;
		}
		if (event.key === "End") {
			const last = enabledItems[enabledItems.length - 1];
			return last ? options.onHighlight(last.value) : undefined;
		}
		if ((event.key === "Enter" || event.key === " ") && currentIndex >= 0) {
			const active = enabledItems[currentIndex];
			return active ? active.onSelect : undefined;
		}
		return undefined;
	};
	const menu = h.div
		.class("eui-menu")
		.popover(options.mode ?? "auto", options.open, options.sourceId ? { source: options.sourceId } : undefined)
		.attrs({
			id: options.id,
			role: "menu",
			"aria-label": options.ariaLabel,
			"data-open": options.open ? "" : undefined,
			"data-closed": options.open ? undefined : "",
		})
		.on("keydown", handleKeyDown, { preventDefault: true })
		.children(
			options.items.map((item) =>
				h.button
					.key(item.value)
					.class("eui-menu-item")
					.attrs({
						type: "button",
						role: "menuitem",
						"data-danger": item.danger ? "" : undefined,
						"data-highlighted": item.value === options.highlightedValue ? "" : undefined,
						"data-disabled": item.disabled ? "" : undefined,
					})
					.disabled(item.disabled === true)
					.on("click", item.onSelect)
					.children(item.label),
			),
		);
	return options.onToggle ? menu.on("toggle", options.onToggle) : menu;
};
