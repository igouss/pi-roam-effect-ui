// Pure `.ts` web facet for `igouss.smoke-consumer`.
// ZERO React imports, ZERO `.tsx`, ZERO `defineEffectFeature` closure,
// ZERO duplicate schemas, ZERO string slot IDs!

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import {
	type DomainCommandFailure,
	domainThingWeb,
	Elanor,
	matchQueryResult,
	PiUi,
	registerThingPage,
	Ui,
} from "../../src/web/index.ts";
import { messages, SmokeDoc, SmokeDocView } from "./contract.ts";

/** Typed client derived automatically from `SmokeDoc` (Views -> Queries, Commands -> Commands). */
export const smokeWeb = domainThingWeb(SmokeDoc);

const formatDomainError = (error: DomainCommandFailure): string => {
	if (error._tag === "DomainRejected") {
		const rej = error.rejection as {
			readonly _tag: string;
			readonly maxLength?: number;
			readonly actualLength?: number;
		};
		if (rej._tag === "TitleEmpty") return "Title cannot be empty.";
		if (rej._tag === "NotesTooLong") {
			return `Notes too long (${rej.actualLength ?? 0} / ${rej.maxLength ?? 500} characters).`;
		}
		return rej._tag;
	}
	return error.message;
};

// ---------------------------------------------------------------------------
// Settings View — explicit `draft` + `save` tagged unions, zero flag soup
// ---------------------------------------------------------------------------

const SettingsDraft = Schema.Union([
	Schema.TaggedStruct("Synced", {}),
	Schema.TaggedStruct("Editing", {
		title: Schema.String,
		notes: Schema.String,
	}),
]);

const ActionStatus = Schema.Union([
	Schema.TaggedStruct("Idle", {}),
	Schema.TaggedStruct("Saving", {}),
	Schema.TaggedStruct("Failed", {
		kind: Schema.Literals(["rejected", "refused", "failed"]),
		message: Schema.String,
	}),
]);

const SettingsMessage = UiSchema.TaggedEnum({
	TitleChanged: { title: Schema.String },
	NotesChanged: { notes: Schema.String },
	ResetDraft: {},
	SavePressed: {},
	SaveSucceeded: {},
	SaveFailed: {
		kind: Schema.Literals(["rejected", "refused", "failed"]),
		message: Schema.String,
	},
});

export const SmokeDocSettings = Html.component({
	name: "SmokeDocSettings",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
		readOnly: Schema.optional(Schema.Boolean),
		kept: Schema.optional(Schema.Unknown),
	}),
	model: Schema.Struct({
		draft: SettingsDraft,
		save: ActionStatus,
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
				const live =
					$.queries.doc._tag === "Success"
						? ($.queries.doc.value as { readonly data: { readonly title: string; readonly notes: string } }).data
						: { title: "", notes: "" };
				const base = $.model.draft._tag === "Editing" ? $.model.draft : live;
				return $.evolve({
					draft: { _tag: "Editing" as const, title, notes: base.notes },
					save: { _tag: "Idle" as const },
				});
			},
			NotesChanged: ({ notes }) => {
				const live =
					$.queries.doc._tag === "Success"
						? ($.queries.doc.value as { readonly data: { readonly title: string; readonly notes: string } }).data
						: { title: "", notes: "" };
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
							onFailure: (error: DomainCommandFailure) =>
								SettingsMessage.SaveFailed({
									kind:
										error._tag === "DomainRejected"
											? "rejected"
											: error._tag === "ChordRefusedError"
												? "refused"
												: "failed",
									message: formatDomainError(error),
								}),
						}),
					),
				);
			},
			SaveSucceeded: () =>
				$.evolve({
					draft: { _tag: "Synced" as const },
					save: { _tag: "Idle" as const },
				}),
			SaveFailed: ({ kind, message: errMsg }) =>
				$.evolve({
					save: { _tag: "Failed" as const, kind, message: errMsg },
				}),
		}),
	view: (h, model) =>
		matchQueryResult(h.queries.doc, {
			loading: () => h.div(Ui.UiLoadingStatus(h, { key: "smoke-settings", label: "Loading document..." })),
			unavailable: () => h.div(Ui.UiNotAvailable(h, { title: "Document not available." })),
			failed: (error) => h.div(Ui.UiErrorLine(h, { message: (error as { readonly message: string }).message })),
			ready: (rawSnap) => {
				const snap = rawSnap as {
					readonly data: { readonly title: string; readonly enabled: boolean; readonly notes: string };
					readonly can: Readonly<Record<string, boolean>>;
				};
				const effective = model.draft._tag === "Editing" ? model.draft : snap.data;
				const isDirty = model.draft._tag === "Editing";
				const isSaving = model.save._tag === "Saving";
				const readOnly = h.props.readOnly === true || snap.can.edit === false;
				return h.div(
					Ui.UiCard(h, {
						selectable: true,
						children: [
							Ui.UiStack(h, {
								gap: "md",
								children: [
									Ui.UiRowHeading(h, { title: "Document Settings" }),
									Ui.UiField(h, {
										label: "Title",
										id: `smoke-title-${h.props.thing}`,
										children: [
											Ui.UiTextInput(h, {
												id: `smoke-title-${h.props.thing}`,
												value: effective.title,
												disabled: readOnly || isSaving,
												onChange: (title) => SettingsMessage.TitleChanged({ title }),
											}),
										],
									}),
									Ui.UiField(h, {
										label: "Notes",
										id: `smoke-notes-${h.props.thing}`,
										children: [
											Ui.UiTextArea(h, {
												id: `smoke-notes-${h.props.thing}`,
												value: effective.notes,
												disabled: readOnly || isSaving,
												onChange: (notes) => SettingsMessage.NotesChanged({ notes }),
											}),
										],
									}),
									model.save._tag === "Failed"
										? Elanor.Notice(h, {
												semantic: "negative",
												title:
													model.save.kind === "rejected"
														? "Validation rejected"
														: model.save.kind === "refused"
															? "Refused"
															: "Save failed",
												detail: model.save.message,
											})
										: null,
									Ui.UiRow(h, {
										gap: "xs",
										justify: "end",
										children: [
											isDirty
												? Ui.UiButton(h, {
														hierarchy: "ghost",
														disabled: isSaving,
														onPress: SettingsMessage.ResetDraft(),
														children: ["Reset"],
													})
												: null,
											Ui.UiButton(h, {
												hierarchy: "primary",
												pending: isSaving,
												disabled: readOnly || !isDirty,
												onPress: SettingsMessage.SavePressed(),
												children: ["Save"],
											}),
										],
									}),
								],
							}),
						],
					}),
				);
			},
		}),
});

// ---------------------------------------------------------------------------
// Status View
// ---------------------------------------------------------------------------

export const SmokeDocStatus = Html.component({
	name: "SmokeDocStatus",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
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
		matchQueryResult(h.queries.doc, {
			loading: () => h.div(Ui.UiBadge(h, { tone: "neutral", children: ["Loading"] })),
			unavailable: () => h.div(Ui.UiBadge(h, { tone: "neutral", children: ["Unavailable"] })),
			failed: () => h.div(Ui.UiBadge(h, { tone: "negative", children: ["Error"] })),
			ready: (rawSnap) => {
				const snap = rawSnap as {
					readonly data: { readonly title: string; readonly enabled: boolean; readonly notes: string };
				};
				return h.div(
					Ui.UiRow(h, {
						gap: "xs",
						align: "center",
						children: [
							Ui.UiBadge(h, {
								tone: snap.data.enabled ? "positive" : "neutral",
								children: [snap.data.enabled ? "Enabled" : "Disabled"],
							}),
							h.span.attr("data-selectable", "").children(snap.data.title),
						],
					}),
				);
			},
		}),
});

// ---------------------------------------------------------------------------
// Main Screen View — reads 1-wave hydrated `h.queries.doc`, inline Elanor + PiUi
// ---------------------------------------------------------------------------

const ScreenMessage = UiSchema.TaggedEnum({
	FilterChanged: { query: Schema.String },
	TogglePressed: { enabled: Schema.Boolean },
	ToggleSucceeded: {},
	ToggleFailed: { message: Schema.String },
});

export const SmokeDocScreen = Html.component({
	name: "SmokeDocScreen",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
	}),
	model: Schema.Struct({
		filter: Schema.String,
		toggleState: ActionStatus,
	}),
	message: ScreenMessage,
	queries: {
		doc: {
			query: smokeWeb.queries.doc,
			args: ({ props }) => ({ workspace: props.workspace, thing: props.thing }),
		},
	},
}).make({
	init: () => ({
		filter: "",
		toggleState: { _tag: "Idle" },
	}),
	update: ($, message) =>
		ScreenMessage.match(message, {
			FilterChanged: ({ query }) => $.evolve({ filter: query }),
			TogglePressed: ({ enabled }) =>
				$.evolve({ toggleState: { _tag: "Saving" as const } }).run(
					smokeWeb.commands.ToggleSmokeDoc.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						enabled,
					}).pipe(
						Command.match({
							onSuccess: () => ScreenMessage.ToggleSucceeded(),
							onFailure: (error: DomainCommandFailure) =>
								ScreenMessage.ToggleFailed({ message: formatDomainError(error) }),
						}),
					),
				),
			ToggleSucceeded: () => $.evolve({ toggleState: { _tag: "Idle" as const } }),
			ToggleFailed: ({ message: errMsg }) =>
				$.evolve({ toggleState: { _tag: "Failed" as const, kind: "failed" as const, message: errMsg } }),
		}),
	view: (h, model) =>
		matchQueryResult(h.queries.doc, {
			loading: () => h.div(Ui.UiLoadingStatus(h, { key: "smoke-doc", label: "Loading smoke doc..." })),
			unavailable: () => h.div(Ui.UiNotAvailable(h, { title: "Document not available." })),
			failed: (error) => h.div(Ui.UiErrorLine(h, { message: (error as { readonly message: string }).message })),
			ready: (rawSnap) => {
				const snap = rawSnap as {
					readonly data: { readonly title: string; readonly enabled: boolean; readonly notes: string };
					readonly can: Readonly<Record<string, boolean>>;
				};
				const isSaving = model.toggleState._tag === "Saving";
				const noteMatches =
					model.filter.trim().length === 0 ||
					snap.data.notes.toLowerCase().includes(model.filter.trim().toLowerCase());
				return h.div(
					Ui.UiCard(h, {
						selectable: true,
						children: [
							Ui.UiStack(h, {
								gap: "md",
								children: [
									Ui.UiRow(h, {
										justify: "between",
										align: "center",
										children: [
											Ui.UiRow(h, {
												gap: "xs",
												align: "center",
												children: [
													PiUi.Icon(h, { name: "bolt" }),
													h.h2.attr("data-selectable", "").children(snap.data.title),
												],
											}),
											Elanor.Chip(h, {
												label: snap.data.enabled ? "Enabled" : "Disabled",
												semantic: snap.data.enabled ? "positive" : "neutral",
											}),
										],
									}),
									Ui.UiSearchField(h, {
										value: model.filter,
										placeholder: "Filter notes...",
										clearLabel: "Clear filter",
										onChange: (query) => ScreenMessage.FilterChanged({ query }),
									}),
									noteMatches
										? h.p.attr("data-selectable", "").children(snap.data.notes)
										: Ui.UiRowNote(h, { children: ["No matching notes."] }),
									model.toggleState._tag === "Failed"
										? Ui.UiErrorLine(h, { message: model.toggleState.message })
										: null,
									Ui.UiButton(h, {
										hierarchy: "primary",
										pending: isSaving,
										disabled: snap.can.edit === false,
										onPress: ScreenMessage.TogglePressed({ enabled: !snap.data.enabled }),
										children: [snap.data.enabled ? "Disable" : "Enable"],
									}),
								],
							}),
						],
					}),
				);
			},
		}),
});

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	registerThingPage(self, SmokeDoc, {
		title: messages.message("kindTitle"),
		icon: "bolt",
		layer: smokeWeb.layer,
		views: [
			{
				id: SmokeDocView,
				title: messages.message("viewTitle"),
				area: "main",
				component: SmokeDocScreen,
			},
		],
		settings: {
			component: SmokeDocSettings,
		},
		status: {
			component: SmokeDocStatus,
		},
	});
});
