// Typed inline Effect UI wrappers for Pi Roam's native React components and
// `@earendil-works/pi-roam/v1/web/transcript` tokens.
// Pure `.ts`, zero JSX, zero string slot IDs.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Settings } from "@earendil-works/pi-roam/v1/web";
import {
	PathChip,
	SessionComposer,
	ThingItem,
	Transcript,
	WorkingMark,
} from "@earendil-works/pi-roam/v1/web/transcript";
import * as Schema from "effect/Schema";
import type { Html } from "effect/ui/html";
import { createElement } from "react";
import { defineReactPortal, mountReactComponent } from "../portal.ts";
import { PI_ICONS, type PiIconName } from "./icons.ts";

export const WorkingMarkMount = defineReactPortal("PiWorkingMark", {
	args: {
		working: Schema.Boolean,
		className: Schema.optional(Schema.String),
	},
	paint: (node, { working }) => {
		node.dataset.working = working ? "true" : "false";
	},
	render: ({ working, className }) => createElement(WorkingMark, { working, className }),
});

export const PiIconMount = defineReactPortal("PiIcon", {
	args: {
		name: Schema.Literals(Object.keys(PI_ICONS) as Array<PiIconName>),
		className: Schema.optional(Schema.String),
	},
	paint: (node, { name }) => {
		node.dataset.piIcon = name;
	},
	render: ({ name, className }) => {
		const Icon = PI_ICONS[name];
		return createElement(Icon, className !== undefined ? { className } : undefined);
	},
});

export const PiSettingsMount = defineReactPortal("PiSettings", {
	args: {
		workspace: Schema.String,
		thing: Schema.optional(Schema.String),
		titled: Schema.optional(Schema.Literal("host")),
	},
	paint: (node, { workspace, thing }) => {
		node.dataset.piSettings = thing !== undefined ? `${workspace}:${thing}` : workspace;
	},
	render: ({ workspace, thing, titled }) =>
		createElement(Settings, {
			target:
				thing !== undefined
					? { kind: "thing" as const, workspace: workspace as WorkspaceId, thing: thing as ThingId }
					: { kind: "workspace" as const, workspace: workspace as WorkspaceId },
			...(titled !== undefined ? { titled } : {}),
		}),
});

export const PiUi = {
	WorkingMark: <Msg>(
		h: Html.H<Msg>,
		options: {
			readonly working: boolean;
			readonly className?: string | undefined;
		},
	) =>
		h.span
			.class("eui-working-mark-slot")
			.attr("aria-hidden", "true")
			.onMount(
				WorkingMarkMount({
					working: options.working,
					...(options.className !== undefined ? { className: options.className } : {}),
				}),
			)
			.children(h.span.class("eui-working-mark-fallback")),

	Icon: <Msg>(
		h: Html.H<Msg>,
		options: {
			readonly name: PiIconName;
			readonly className?: string | undefined;
		},
	) =>
		h.span
			.class("eui-icon-slot")
			.attr("aria-hidden", "true")
			.onMount(
				PiIconMount({
					name: options.name,
					...(options.className !== undefined ? { className: options.className } : {}),
				}),
			),

	Settings: <Msg>(
		h: Html.H<Msg>,
		options: {
			readonly workspace: WorkspaceId | string;
			readonly thing?: ThingId | string | undefined;
			readonly titled?: "host" | undefined;
		},
	) =>
		h.div.onMount(
			PiSettingsMount({
				workspace: String(options.workspace),
				...(options.thing !== undefined ? { thing: String(options.thing) } : {}),
				...(options.titled !== undefined ? { titled: options.titled } : {}),
			}),
		),

	Transcript: <Msg>(h: Html.H<Msg>, props: Parameters<typeof Transcript>[0]) =>
		h.div.onMount(mountReactComponent(() => createElement(Transcript, props))),

	SessionComposer: <Msg>(h: Html.H<Msg>, props: Parameters<typeof SessionComposer>[0]) =>
		h.div.onMount(mountReactComponent(() => createElement(SessionComposer, props))),

	PathChip: <Msg>(h: Html.H<Msg>, props: Parameters<typeof PathChip>[0]) =>
		h.span.onMount(mountReactComponent(() => createElement(PathChip, props))),

	ThingItem: <Msg>(h: Html.H<Msg>, props: Parameters<typeof ThingItem>[0]) =>
		h.div.onMount(mountReactComponent(() => createElement(ThingItem, props))),
} as const;
