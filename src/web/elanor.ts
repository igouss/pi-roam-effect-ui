// Typed inline Effect UI wrappers for real `@earendil-works/elanor-react`
// components (host-provided at 0 KB bundle cost, zero JSX, zero string slot IDs).

import { Chip, EmptyState, FileCard, Notice } from "@earendil-works/elanor-react";
import * as Schema from "effect/Schema";
import * as Component from "effect/ui/Component";
import type { Html } from "effect/ui/html";
import * as Mount from "effect/ui/Mount";
import { type ComponentType, createElement } from "react";
import { defineReactPortal, defineReactStreamPortal, mountReactComponent } from "../portal.ts";

export type ElanorNoticeEvent = { readonly _tag: "Action" } | { readonly _tag: "Close" };

export const ElanorNoticeMount = defineReactStreamPortal<
	"ElanorNotice",
	{
		readonly semantic: Schema.optional<Schema.Literals<readonly ["info", "positive", "warning", "negative"]>>;
		readonly title: Schema.String;
		readonly detail: Schema.optional<Schema.String>;
		readonly actionLabel: Schema.optional<Schema.String>;
		readonly closable: Schema.Boolean;
	},
	ElanorNoticeEvent
>("ElanorNotice", {
	args: {
		semantic: Schema.optional(Schema.Literals(["info", "positive", "warning", "negative"])),
		title: Schema.String,
		detail: Schema.optional(Schema.String),
		actionLabel: Schema.optional(Schema.String),
		closable: Schema.Boolean,
	},
	paint: (node, { title, semantic }) => {
		node.dataset.elanor = "notice";
		if (semantic !== undefined) node.dataset.semantic = semantic;
		node.textContent = title;
	},
	render: (args, emit) =>
		createElement(
			Notice.Root,
			{
				...(args.semantic !== undefined ? { semantic: args.semantic as never } : {}),
				...(args.detail !== undefined ? { defaultOpen: true } : {}),
				...(args.closable ? { onClose: () => emit({ _tag: "Close" }) } : {}),
			},
			createElement(Notice.Title, null, args.title),
			args.detail !== undefined ? createElement(Notice.Detail, null, args.detail) : null,
			args.actionLabel !== undefined
				? createElement(
						Notice.Actions,
						null,
						createElement(Notice.Action, { onClick: () => emit({ _tag: "Action" }) }, args.actionLabel),
					)
				: null,
			args.closable ? createElement(Notice.Close, { "aria-label": "Close" }) : null,
		),
});

export const ElanorEmptyStateMount = defineReactStreamPortal<
	"ElanorEmptyState",
	{
		readonly title: Schema.String;
		readonly description: Schema.optional<Schema.String>;
		readonly actionLabel: Schema.optional<Schema.String>;
	},
	{ readonly _tag: "Action" }
>("ElanorEmptyState", {
	args: {
		title: Schema.String,
		description: Schema.optional(Schema.String),
		actionLabel: Schema.optional(Schema.String),
	},
	paint: (node, { title }) => {
		node.dataset.elanor = "empty-state";
		node.textContent = title;
	},
	render: (args, emit) =>
		createElement(
			EmptyState.Root,
			null,
			createElement(
				EmptyState.Body,
				null,
				createElement(
					EmptyState.Copy,
					null,
					createElement(EmptyState.Title, { level: 3 }, args.title),
					args.description !== undefined ? createElement(EmptyState.Description, null, args.description) : null,
				),
				args.actionLabel !== undefined
					? createElement(
							EmptyState.Actions,
							null,
							createElement(
								"button",
								{ type: "button", className: "eui-btn", onClick: () => emit({ _tag: "Action" }) },
								args.actionLabel,
							),
						)
					: null,
			),
		),
});

export const ElanorFileCardMount = defineReactStreamPortal<
	"ElanorFileCard",
	{
		readonly title: Schema.String;
		readonly description: Schema.optional<Schema.String>;
		readonly actionLabel: Schema.optional<Schema.String>;
	},
	{ readonly _tag: "Action" }
>("ElanorFileCard", {
	args: {
		title: Schema.String,
		description: Schema.optional(Schema.String),
		actionLabel: Schema.optional(Schema.String),
	},
	paint: (node, { title }) => {
		node.dataset.elanor = "file-card";
		node.textContent = title;
	},
	render: (args, emit) =>
		createElement(
			FileCard.Root,
			null,
			createElement(FileCard.Title, null, args.title),
			args.description !== undefined ? createElement(FileCard.Description, null, args.description) : null,
			args.actionLabel !== undefined
				? createElement(
						FileCard.Actions,
						null,
						createElement(
							"button",
							{ type: "button", className: "eui-btn", onClick: () => emit({ _tag: "Action" }) },
							args.actionLabel,
						),
					)
				: null,
		),
});

export const ElanorChipMount = defineReactStreamPortal<
	"ElanorChip",
	{
		readonly label: Schema.String;
		readonly variant: Schema.optional<Schema.String>;
		readonly semantic: Schema.optional<Schema.String>;
		readonly removable: Schema.Boolean;
	},
	{ readonly _tag: "Remove" }
>("ElanorChip", {
	args: {
		label: Schema.String,
		variant: Schema.optional(Schema.String),
		semantic: Schema.optional(Schema.String),
		removable: Schema.Boolean,
	},
	paint: (node, { label }) => {
		node.dataset.elanor = "chip";
		node.textContent = label;
	},
	render: (args, emit) =>
		createElement(
			Chip.Root,
			{
				...(args.variant !== undefined ? { variant: args.variant as never } : {}),
				...(args.semantic !== undefined ? { semantic: args.semantic as never } : {}),
			},
			createElement(Chip.Label, null, args.label),
			args.removable
				? createElement(Chip.Remove, {
						"aria-label": `Remove ${args.label}`,
						onClick: () => emit({ _tag: "Remove" }),
					})
				: null,
		),
});

export const ElanorStaticMount = defineReactPortal("ElanorStatic", {
	args: { render: Schema.Any },
	paint: () => {},
	render: ({ render }) => (typeof render === "function" ? (render as () => unknown)() : render),
});

/**
 * Real `@earendil-works/elanor-react` components usable inline inside pure `.ts`
 * Effect UI `view` functions via dynamic `createPortal`.
 */
export const Elanor = {
	Notice: <Msg>(
		h: Html.H<Msg>,
		options: {
			readonly semantic?: "info" | "positive" | "warning" | "negative" | undefined;
			readonly title: string;
			readonly detail?: string | undefined;
			readonly actionLabel?: string | undefined;
			readonly onAction?: NoInfer<Msg> | undefined;
			readonly onClose?: NoInfer<Msg> | undefined;
		},
	) => {
		const issued = ElanorNoticeMount({
			...(options.semantic !== undefined ? { semantic: options.semantic } : {}),
			title: options.title,
			...(options.detail !== undefined ? { detail: options.detail } : {}),
			...(options.actionLabel !== undefined ? { actionLabel: options.actionLabel } : {}),
			closable: options.onClose !== undefined,
		});
		const el = h.div.attr("data-elanor", "notice");
		const tagged = options.semantic !== undefined ? el.attr("data-semantic", options.semantic) : el;
		if (options.onAction !== undefined || options.onClose !== undefined) {
			const onAction = options.onAction;
			const onClose = options.onClose;
			return tagged.onMount(
				issued.pipe(
					Mount.map((event) => {
						if (event._tag === "Action" && onAction !== undefined) return onAction;
						if (event._tag === "Close" && onClose !== undefined) return onClose;
						return Component.noop as unknown as Msg;
					}),
				),
			);
		}
		return tagged.onMount(issued.pipe(Mount.map(() => Component.noop as unknown as Msg)));
	},

	EmptyState: <Msg>(
		h: Html.H<Msg>,
		options: {
			readonly title: string;
			readonly description?: string | undefined;
			readonly actionLabel?: string | undefined;
			readonly onAction?: NoInfer<Msg> | undefined;
		},
	) => {
		const issued = ElanorEmptyStateMount({
			title: options.title,
			...(options.description !== undefined ? { description: options.description } : {}),
			...(options.actionLabel !== undefined ? { actionLabel: options.actionLabel } : {}),
		});
		const el = h.div.attr("data-elanor", "empty-state");
		return options.onAction !== undefined
			? el.onMount(issued.pipe(Mount.map(() => options.onAction as Msg)))
			: el.onMount(issued.pipe(Mount.map(() => Component.noop as unknown as Msg)));
	},

	FileCard: <Msg>(
		h: Html.H<Msg>,
		options: {
			readonly title: string;
			readonly description?: string | undefined;
			readonly actionLabel?: string | undefined;
			readonly onAction?: NoInfer<Msg> | undefined;
		},
	) => {
		const issued = ElanorFileCardMount({
			title: options.title,
			...(options.description !== undefined ? { description: options.description } : {}),
			...(options.actionLabel !== undefined ? { actionLabel: options.actionLabel } : {}),
		});
		const el = h.div.attr("data-elanor", "file-card");
		return options.onAction !== undefined
			? el.onMount(issued.pipe(Mount.map(() => options.onAction as Msg)))
			: el.onMount(issued.pipe(Mount.map(() => Component.noop as unknown as Msg)));
	},

	Chip: <Msg>(
		h: Html.H<Msg>,
		options: {
			readonly label: string;
			readonly variant?: string | undefined;
			readonly semantic?: string | undefined;
			readonly onRemove?: NoInfer<Msg> | undefined;
		},
	) => {
		const issued = ElanorChipMount({
			label: options.label,
			...(options.variant !== undefined ? { variant: options.variant } : {}),
			...(options.semantic !== undefined ? { semantic: options.semantic } : {}),
			removable: options.onRemove !== undefined,
		});
		const el = h.span.attr("data-elanor", "chip");
		const tagged = options.semantic !== undefined ? el.attr("data-semantic", options.semantic) : el;
		return options.onRemove !== undefined
			? tagged.onMount(issued.pipe(Mount.map(() => options.onRemove as Msg)))
			: tagged.onMount(issued.pipe(Mount.map(() => Component.noop as unknown as Msg)));
	},

	Component: <Msg, P extends object>(h: Html.H<Msg>, Component: ComponentType<P>, props: P) =>
		h.div.onMount(mountReactComponent(() => createElement(Component, props))),
} as const;
