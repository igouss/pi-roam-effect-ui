// Typed inline Effect UI wrappers for Pi Roam's native React components and
// `@earendil-works/pi-roam/v1/web/transcript` tokens.
// Pure `.ts`, zero JSX, zero string slot IDs.

import type { TextMembers, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CodeText,
	ErrorLine,
	Settings,
	TextEditor,
	useCollabText,
	useErrorText,
	useHeld,
} from "@earendil-works/pi-roam/v1/web";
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
import type { AnyDomainThing } from "../domain/thing.ts";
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

export const PiCodeTextMount = defineReactPortal("PiCodeText", {
	args: {
		code: Schema.String,
		language: Schema.optional(Schema.String),
	},
	paint: (node, { language }) => {
		if (language !== undefined) node.dataset.language = language;
	},
	render: ({ code, language }) => createElement(CodeText, { code, language }),
});

export interface CollabTextEditorOptions<DT extends AnyDomainThing = AnyDomainThing> {
	readonly target: DT | { readonly contract: Parameters<typeof useHeld>[0] };
	readonly text: TextMembers<string> | (keyof DT["texts"] & string);
	readonly workspace: WorkspaceId | string;
	readonly thing: ThingId | string;
	readonly readTick?: string | undefined;
	readonly writeTick?: string | undefined;
	readonly language?: "markdown" | "plain" | undefined;
	readonly label: string;
	readonly className?: string | undefined;
}

function isDomainThingTarget(target: CollabTextEditorOptions["target"]): target is AnyDomainThing {
	return "texts" in target && "contract" in target;
}

function CollabTextEditorHost({
	contract,
	textMembers,
	workspace,
	thing,
	readTick,
	writeTick,
	language,
	label,
	className,
}: {
	readonly contract: Parameters<typeof useHeld>[0];
	readonly textMembers: TextMembers<string>;
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly readTick: string;
	readonly writeTick: string;
	readonly language: "markdown" | "plain";
	readonly label: string;
	readonly className?: string | undefined;
}) {
	const hold = useHeld(contract, { workspace, thing } as never, []);
	const errorText = useErrorText();
	const can = hold.kind === "ready" ? (hold.held.can as Readonly<Record<string, unknown>>) : undefined;
	const readGrant = can?.[readTick] as Parameters<typeof useCollabText>[1];
	const writeGrant = can?.[writeTick] as Parameters<typeof useCollabText>[2];
	const collab = useCollabText(textMembers, readGrant, writeGrant);

	if (hold.kind === "failed") {
		return createElement(ErrorLine, { text: hold.error });
	}
	if (collab.kind === "failed") {
		return createElement(ErrorLine, { text: errorText(collab.error) });
	}
	if (collab.kind !== "open") {
		return null;
	}
	return createElement(TextEditor, {
		text: collab,
		language,
		label,
		...(className !== undefined ? { className } : {}),
	});
}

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
			.attr("data-working", options.working ? "true" : "false")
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
			.attr("data-pi-icon", options.name)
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
		h.div
			.attr(
				"data-pi-settings",
				options.thing !== undefined ? `${options.workspace}:${options.thing}` : String(options.workspace),
			)
			.onMount(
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

	CodeText: <Msg>(
		h: Html.H<Msg>,
		options: {
			readonly code: string;
			readonly language?: string | undefined;
		},
	) => {
		const el = options.language !== undefined ? h.div.attr("data-language", options.language) : h.div;
		return el.onMount(
			PiCodeTextMount({
				code: options.code,
				...(options.language !== undefined ? { language: options.language } : {}),
			}),
		);
	},

	/**
	 * Mounts Pi Roam's collaborative CodeMirror 6 `TextEditor` backed by `useHeld`
	 * + `useCollabText` (reusing the page's `HeldStore` hold — zero duplicate holds).
	 */
	CollabTextEditor: <Msg, DT extends AnyDomainThing = AnyDomainThing>(
		h: Html.H<Msg>,
		options: CollabTextEditorOptions<DT>,
	) => {
		const isDomain = isDomainThingTarget(options.target);
		const textSpec = isDomain && typeof options.text === "string" ? options.target.texts[options.text] : undefined;
		const textMembers = typeof options.text === "string" ? textSpec?.members : options.text;
		if (textMembers === undefined) {
			throw new Error(`PiUi.CollabTextEditor: unknown text "${String(options.text)}".`);
		}
		const readTick = options.readTick ?? textSpec?.readTick ?? (isDomain ? options.target.readTick : "read");
		const writeTick = options.writeTick ?? textSpec?.writeTick ?? (isDomain ? options.target.writeTick : "edit");
		return h.div.onMount(
			mountReactComponent(() =>
				createElement(CollabTextEditorHost, {
					contract: options.target.contract as Parameters<typeof useHeld>[0],
					textMembers,
					workspace: options.workspace as WorkspaceId,
					thing: options.thing as ThingId,
					readTick,
					writeTick,
					language: options.language ?? "markdown",
					label: options.label,
					className: options.className,
				}),
			),
		);
	},
} as const;
