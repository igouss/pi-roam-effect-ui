// Pure `.ts` web facet for `igouss.smoke-consumer`.
// ZERO React imports, ZERO `.tsx`, ZERO registration wrappers, ZERO duplicate schemas!

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BoltIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { type DomainCommandFailure, domainThingWeb } from "../../src/domain/web.ts";
import {
	effectView,
	matchChordQuery,
	PiTheme,
	PiThingIdSchema,
	PiWorkspaceIdSchema,
	reactPortal,
} from "../../src/web/index.ts";
import { messages, SmokeDoc, SmokeDocView } from "./contract.ts";
import type { NotesTooLong, TitleEmpty } from "./domain.ts";

export const smokeWeb = domainThingWeb(SmokeDoc, { optimistic: "predict" });

const Bolt = reactPortal(BoltIcon);

const formatDomainError = (error: DomainCommandFailure<TitleEmpty | NotesTooLong>): string => {
	if (error._tag === "DomainRejected") {
		const rej = error.rejection;
		if (rej._tag === "TitleEmpty") return "Title cannot be empty.";
		if (rej._tag === "NotesTooLong") {
			return `Notes too long (${String(rej.actualLength)} / ${String(rej.maxLength)} characters).`;
		}
		return "Rejected";
	}
	return error.message;
};

const SettingsDraft = Schema.Union([
	Schema.TaggedStruct("Synced", {}),
	Schema.TaggedStruct("Editing", {
		title: Schema.String,
		notes: Schema.String,
	}),
]);

const SaveState = Schema.Union([
	Schema.TaggedStruct("Idle", {}),
	Schema.TaggedStruct("Saving", {}),
	Schema.TaggedStruct("Failed", { message: Schema.String }),
]);

const SettingsMessage = UiSchema.TaggedEnum({
	TitleChanged: { title: Schema.String },
	NotesChanged: { notes: Schema.String },
	ResetDraft: {},
	SavePressed: {},
	SaveSucceeded: {},
	SaveFailed: { message: Schema.String },
});

export const SmokeDocSettings = Html.component({
	name: "SmokeDocSettings",
	props: Schema.Struct({
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
		readOnly: Schema.optional(Schema.Boolean),
	}),
	model: Schema.Struct({
		draft: SettingsDraft,
		save: SaveState,
	}),
	message: SettingsMessage,
	queries: {
		doc: {
			query: smokeWeb.queries.doc,
			args: ({ props }) => ({ workspace: props.workspace, thing: props.thing }),
		},
	},
}).make({
	init: () => ({
		draft: { _tag: "Synced" },
		save: { _tag: "Idle" },
	}),
	update: ($, message) =>
		SettingsMessage.match(message, {
			TitleChanged: ({ title }) => {
				const live = $.queries.doc._tag === "Success" ? $.queries.doc.value.data : { title: "", notes: "" };
				const base = $.model.draft._tag === "Editing" ? $.model.draft : live;
				return $.evolve({
					draft: { _tag: "Editing" as const, title, notes: base.notes },
					save: { _tag: "Idle" as const },
				});
			},
			NotesChanged: ({ notes }) => {
				const live = $.queries.doc._tag === "Success" ? $.queries.doc.value.data : { title: "", notes: "" };
				const base = $.model.draft._tag === "Editing" ? $.model.draft : live;
				return $.evolve({
					draft: { _tag: "Editing" as const, title: base.title, notes },
					save: { _tag: "Idle" as const },
				});
			},
			ResetDraft: () => $.evolve({ draft: { _tag: "Synced" as const }, save: { _tag: "Idle" as const } }),
			SavePressed: () => {
				if ($.model.draft._tag !== "Editing") return $;
				const { title, notes } = $.model.draft;
				return $.evolve({ save: { _tag: "Saving" as const } }).run(
					smokeWeb.commands.ConfigureSmokeDoc.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						title,
						notes,
					}).pipe(
						Command.match({
							onSuccess: () => SettingsMessage.SaveSucceeded(),
							onFailure: (error) => SettingsMessage.SaveFailed({ message: formatDomainError(error) }),
						}),
					),
				);
			},
			SaveSucceeded: () =>
				$.evolve({
					draft: { _tag: "Synced" as const },
					save: { _tag: "Idle" as const },
				}),
			SaveFailed: ({ message: errMsg }) =>
				$.evolve({ save: { _tag: "Failed" as const, message: errMsg } }),
		}),
	view: (h, model) =>
		matchChordQuery(h.queries.doc, {
			loading: () => h.div.class("eui-note").children("Loading document..."),
			unavailable: () => h.div.class("eui-note").children("Document not available."),
			failed: (error) => h.div.class("eui-error-line").children(error.message),
			ready: (snap) => {
				const effective = model.draft._tag === "Editing" ? model.draft : snap.data;
				const isDirty = model.draft._tag === "Editing";
				const isSaving = model.save._tag === "Saving";
				const readOnly = h.props.readOnly === true || snap.can.edit !== true;
				return h.div.class("eui-card eui-stack").attr("data-selectable", "").children(
					h.h3("Document Settings"),
					h.label.class("eui-stack").children(
						h.span("Title"),
						h.input
							.class("eui-input")
							.attr("id", `smoke-title-${h.props.thing}`)
							.value(effective.title)
							.disabled(readOnly || isSaving)
							.on("input", (ev) => SettingsMessage.TitleChanged({ title: ev.value })),
					),
					h.label.class("eui-stack").children(
						h.span("Notes"),
						h.textarea
							.class("eui-textarea")
							.attr("id", `smoke-notes-${h.props.thing}`)
							.value(effective.notes)
							.disabled(readOnly || isSaving)
							.on("input", (ev) => SettingsMessage.NotesChanged({ notes: ev.value })),
					),
					model.save._tag === "Failed"
						? h.div.class("eui-error-line").attr("role", "alert").children(model.save.message)
						: null,
					h.div.class("eui-row").attr("data-justify", "end").children(
						isDirty
							? h.button
									.class("eui-btn")
									.disabled(isSaving)
									.on("click", SettingsMessage.ResetDraft())
									.children("Reset")
							: null,
						h.button
							.class("eui-btn")
							.attr("data-hierarchy", "primary")
							.disabled(readOnly || !isDirty || isSaving)
							.on("click", SettingsMessage.SavePressed())
							.children(isSaving ? "Saving..." : "Save"),
					),
				);
			},
		}),
});

export const SmokeDocStatus = Html.component({
	name: "SmokeDocStatus",
	props: Schema.Struct({
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
	}),
	model: Schema.Struct({}),
	message: Schema.Never,
	queries: {
		doc: {
			query: smokeWeb.queries.doc,
			args: ({ props }) => ({ workspace: props.workspace, thing: props.thing }),
		},
	},
}).make({
	init: () => ({}),
	update: () => ({}),
	view: (h) =>
		matchChordQuery(h.queries.doc, {
			loading: () => h.span.class("eui-badge").children("Loading"),
			unavailable: () => h.span.class("eui-badge").children("Unavailable"),
			failed: () => h.span.class("eui-badge").children("Error"),
			ready: (snap) =>
				h.div.class("eui-row").children(
					h.span.class("eui-badge").children(snap.data.enabled ? "Enabled" : "Disabled"),
					h.span.attr("data-selectable", "").children(snap.data.title),
				),
		}),
});

const ScreenMessage = UiSchema.TaggedEnum({
	FilterChanged: { query: Schema.String },
	TogglePressed: { enabled: Schema.Boolean },
	ToggleSucceeded: {},
	ToggleFailed: { message: Schema.String },
});

export const SmokeDocScreen = Html.component({
	name: "SmokeDocScreen",
	props: Schema.Struct({
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
	}),
	model: Schema.Struct({
		filter: Schema.String,
		toggle: SaveState,
	}),
	message: ScreenMessage,
	reads: {
		theme: PiTheme,
	},
	queries: {
		doc: {
			query: smokeWeb.queries.doc,
			args: ({ props }) => ({ workspace: props.workspace, thing: props.thing }),
		},
	},
}).make({
	init: () => ({
		filter: "",
		toggle: { _tag: "Idle" },
	}),
	update: ($, message) =>
		ScreenMessage.match(message, {
			FilterChanged: ({ query }) => $.evolve({ filter: query }),
			TogglePressed: ({ enabled }) =>
				$.evolve({ toggle: { _tag: "Saving" as const } }).run(
					smokeWeb.commands.ToggleSmokeDoc.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						enabled,
					}).pipe(
						Command.match({
							onSuccess: () => ScreenMessage.ToggleSucceeded(),
							onFailure: (error) => ScreenMessage.ToggleFailed({ message: error.message }),
						}),
					),
				),
			ToggleSucceeded: () => $.evolve({ toggle: { _tag: "Idle" as const } }),
			ToggleFailed: ({ message: errMsg }) =>
				$.evolve({ toggle: { _tag: "Failed" as const, message: errMsg } }),
		}),
	view: (h, model) =>
		matchChordQuery(h.queries.doc, {
			loading: () => h.div.class("eui-note").children("Loading smoke doc..."),
			unavailable: () => h.div.class("eui-note").children("Document not available."),
			failed: (error) => h.div.class("eui-error-line").children(error.message),
			ready: (snap) => {
				const isSaving = model.toggle._tag === "Saving";
				const noteMatches =
					model.filter.trim().length === 0 ||
					snap.data.notes.toLowerCase().includes(model.filter.trim().toLowerCase());
				return h.div
					.class("eui-card eui-stack")
					.attr("data-selectable", "")
					.attr("data-theme", h.reads.theme.mode)
					.children(
					h.div.class("eui-row").attr("data-justify", "between").children(
						h.div.class("eui-row").children(
							Bolt(h, {}),
							h.h2.attr("data-selectable", "").children(snap.data.title),
						),
						h.span.class("eui-badge").children(snap.data.enabled ? "Enabled" : "Disabled"),
					),
					h.input
						.class("eui-input")
						.attr("type", "search")
						.attr("placeholder", "Filter notes...")
						.value(model.filter)
						.on("input", (ev) => ScreenMessage.FilterChanged({ query: ev.value })),
					noteMatches
						? h.p.attr("data-selectable", "").children(snap.data.notes)
						: h.div.class("eui-note").children("No matching notes."),
					model.toggle._tag === "Failed"
						? h.div.class("eui-error-line").children(model.toggle.message)
						: null,
					h.button
						.class("eui-btn")
						.attr("data-hierarchy", "primary")
						.disabled(snap.can.edit !== true || isSaving)
						.on("click", ScreenMessage.TogglePressed({ enabled: !snap.data.enabled }))
						.children(snap.data.enabled ? "Disable" : "Enable"),
				);
			},
		}),
});

const SmokeDocScreenView = effectView(SmokeDocScreen, { layer: smokeWeb.layer });
const SmokeDocSettingsView = effectView(SmokeDocSettings, { layer: smokeWeb.layer });
const SmokeDocStatusView = effectView(SmokeDocStatus, { layer: smokeWeb.layer });

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, SmokeDoc, {
		title: messages.message("kindTitle"),
		icon: BoltIcon,
		views: [
			{
				id: SmokeDocView,
				title: messages.message("viewTitle"),
				area: "main",
				component: SmokeDocScreenView,
			},
		],
		settings: {
			component: SmokeDocSettingsView,
		},
		status: {
			component: SmokeDocStatusView,
		},
	});
});
