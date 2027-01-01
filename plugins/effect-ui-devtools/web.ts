// Pure `.ts` web facet for `igouss.effect-ui-devtools`.
// Contributes `createBrowserDevToolsSink` via Chord `contribute(...)` (never
// React StrictMode) and mounts its Inspector & Settings views with
// `inspect: false` so it never records itself.

import {
	defineFacet,
	type ThingId,
	Translations,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MonitoringIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import {
	effectView,
	makeChordCommand,
	makeChordQuery,
	matchChordQuery,
	PiJsonValueSchema,
	PiThingIdSchema,
	PiWorkspaceIdSchema,
} from "../../src/web/index.ts";
import { EffectUiDebugSinks } from "../effect-ui/contract.web.ts";
import { createBrowserDevToolsSink } from "./browser-sink.ts";
import {
	EffectUiInspector,
	InspectorConfigPatchSchema,
	InspectorConfigSchema,
	InspectorControlResultSchema,
	InspectorView,
	selectPausedSession,
} from "./contract.ts";
import { messages } from "./messages.ts";

const InspectorStateQuery = makeChordQuery("igouss.effect-ui-devtools/state", {
	contract: EffectUiInspector.contract,
	args: { workspace: PiWorkspaceIdSchema, thing: PiThingIdSchema },
	params: ({ workspace, thing }) => ({ workspace: workspace as WorkspaceId, thing: thing as ThingId }),
	read: ["config", "sessions", "pausedAtSeq", "lastIngestedSeq"] as const,
});

const ConfigureInspector = makeChordCommand("igouss.effect-ui-devtools/configure", {
	contract: EffectUiInspector.contract,
	method: "configure",
	args: {
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
		patch: InspectorConfigPatchSchema,
	},
	params: ({ workspace, thing }) => ({ workspace: workspace as WorkspaceId, thing: thing as ThingId }),
	payload: ({ patch }) => patch,
	success: InspectorConfigSchema,
});

const ShowEntryCmd = makeChordCommand("igouss.effect-ui-devtools/showEntry", {
	contract: EffectUiInspector.contract,
	method: "requestControl",
	args: {
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
		session: Schema.String,
		seq: Schema.Number,
	},
	params: ({ workspace, thing }) => ({ workspace: workspace as WorkspaceId, thing: thing as ThingId }),
	payload: ({ session, seq }) => ({ kind: "show-entry" as const, session, seq }),
	success: InspectorControlResultSchema,
});

const ResumeInspector = makeChordCommand("igouss.effect-ui-devtools/resume", {
	contract: EffectUiInspector.contract,
	method: "requestControl",
	args: {
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
		session: Schema.optional(Schema.String),
	},
	params: ({ workspace, thing }) => ({ workspace: workspace as WorkspaceId, thing: thing as ThingId }),
	payload: ({ session }) => ({ kind: "resume" as const, ...(session !== undefined ? { session } : {}) }),
	success: InspectorControlResultSchema,
});

const ClearSessionCmd = makeChordCommand("igouss.effect-ui-devtools/clearSession", {
	contract: EffectUiInspector.contract,
	method: "clearSession",
	args: {
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
		session: Schema.String,
	},
	params: ({ workspace, thing }) => ({ workspace: workspace as WorkspaceId, thing: thing as ThingId }),
	payload: ({ session }) => ({ session }),
	success: Schema.Struct({ ok: Schema.Boolean }),
});

const ListEntriesCmd = makeChordCommand("igouss.effect-ui-devtools/listEntries", {
	contract: EffectUiInspector.contract,
	method: "listEntries",
	args: {
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
		session: Schema.String,
		limit: Schema.Number,
	},
	params: ({ workspace, thing }) => ({ workspace: workspace as WorkspaceId, thing: thing as ThingId }),
	payload: ({ session, limit }) => ({ session, limit }),
	success: Schema.Array(PiJsonValueSchema),
});

const inspectorLayer = Layer.mergeAll(
	InspectorStateQuery.live,
	ConfigureInspector.live,
	ShowEntryCmd.live,
	ResumeInspector.live,
	ClearSessionCmd.live,
	ListEntriesCmd.live,
);

const SettingsMessage = UiSchema.TaggedEnum({
	Toggle: {
		field: Schema.Literals(["recordingEnabled", "streamingEnabled", "dispatchAllowed"]),
		value: Schema.Boolean,
	},
	Failed: { message: Schema.String },
	Saved: {},
});

const InspectorSettings = Html.component({
	name: "EffectUiInspectorSettings",
	props: Schema.Struct({
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
	}),
	model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
	message: SettingsMessage,
	queries: {
		state: {
			query: InspectorStateQuery,
			args: ({ props }) => ({ workspace: props.workspace, thing: props.thing }),
		},
	},
}).make({
	init: () => ({ error: null }),
	update: ($, message) =>
		SettingsMessage.match(message, {
			Toggle: ({ field, value }) =>
				$.evolve({ error: null }).run(
					ConfigureInspector.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						patch: { [field]: value },
					}).pipe(
						Command.match({
							onSuccess: () => SettingsMessage.Saved(),
							onFailure: (err) => SettingsMessage.Failed({ message: err.message }),
						}),
					),
				),
			Saved: () => $.evolve({ error: null }),
			Failed: ({ message: msg }) => $.evolve({ error: msg }),
		}),
	view: (h, model) =>
		matchChordQuery(h.queries.state, {
			loading: () => h.div.class("eui-note").children("Loading inspector settings..."),
			unavailable: () => h.div.class("eui-note").children("Inspector is not available."),
			failed: (err) => h.div.class("eui-error-line").children(err.message),
			ready: (snap) => {
				const cfg = snap.data.config;
				const canEdit = snap.can.control === true;
				const row = (
					label: string,
					description: string,
					field: "recordingEnabled" | "streamingEnabled" | "dispatchAllowed",
					checked: boolean,
				) =>
					h.label.class("eui-switch-row").children(
						h.div.class("eui-row-main").children(
							h.span.class("eui-row-label").children(label),
							h.span.class("eui-row-description").children(description),
						),
						h.input
							.class("eui-checkbox")
							.attr("type", "checkbox")
							.checked(checked)
							.disabled(!canEdit)
							.on("change", SettingsMessage.Toggle({ field, value: !checked })),
					);
				return h.div.class("eui-root eui-card eui-stack").attr("data-gap", "md").children(
					h.h2.class("eui-title-row-heading").children("Effect UI Inspector Settings"),
					model.error !== null
						? h.div.class("eui-notice").attr("data-tone", "negative").attr("role", "alert").children(model.error)
						: null,
					h.div.class("eui-row-list").children(
						row("Record timeline locally", "Capture Effect UI WireEntry frames in the browser.", "recordingEnabled", cfg.recordingEnabled),
						row("Stream timeline to server", "Push encoded WireEntry batches over /chord for inspection.", "streamingEnabled", cfg.streamingEnabled),
						row("Allow agent dispatch", "Let agents dispatch messages to live mounted instances.", "dispatchAllowed", cfg.dispatchAllowed),
					),
				);
			},
		}),
});

const TimelineEntrySummary = Schema.Struct({
	seq: Schema.Number,
	tag: Schema.String,
	detail: Schema.String,
});

const summarizeWireEntry = (raw: unknown): { readonly seq: number; readonly tag: string; readonly detail: string } | null => {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const rec = raw as Record<string, unknown>;
	if (typeof rec.seq !== "number" || typeof rec._tag !== "string") return null;
	const component = typeof rec.component === "string" ? rec.component : "";
	const msg =
		typeof rec.message === "object" && rec.message !== null && "_tag" in rec.message
			? String((rec.message as { _tag: unknown })._tag)
			: "";
	const instance = typeof rec.instance === "number" ? `#${String(rec.instance)}` : "";
	const parts = [component, instance, msg].filter((p) => p.length > 0);
	return { seq: rec.seq, tag: rec._tag, detail: parts.join(" · ") || rec._tag };
};

const ScreenMessage = UiSchema.TaggedEnum({
	ToggleConfig: {
		field: Schema.Literals(["streamingEnabled", "dispatchAllowed"]),
		value: Schema.Boolean,
	},
	SelectSession: { session: Schema.String },
	LoadEntries: { session: Schema.String },
	EntriesLoaded: {
		session: Schema.String,
		entries: Schema.Array(TimelineEntrySummary),
	},
	ShowEntry: { session: Schema.String, seq: Schema.Number },
	Resume: { session: Schema.optional(Schema.String) },
	Clear: { session: Schema.String },
	Done: {},
	Failed: { message: Schema.String },
});

const InspectorScreen = Html.component({
	name: "EffectUiInspectorScreen",
	props: Schema.Struct({
		workspace: PiWorkspaceIdSchema,
		thing: PiThingIdSchema,
	}),
	model: Schema.Struct({
		selectedSession: Schema.NullOr(Schema.String),
		entries: Schema.Array(TimelineEntrySummary),
		loadingEntries: Schema.Boolean,
		error: Schema.NullOr(Schema.String),
	}),
	message: ScreenMessage,
	queries: {
		state: {
			query: InspectorStateQuery,
			args: ({ props }) => ({ workspace: props.workspace, thing: props.thing }),
		},
	},
}).make({
	init: () => ({
		selectedSession: null,
		entries: [],
		loadingEntries: false,
		error: null,
	}),
	update: ($, message) =>
		ScreenMessage.match(message, {
			ToggleConfig: ({ field, value }) =>
				$.evolve({ error: null }).run(
					ConfigureInspector.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						patch: { [field]: value },
					}).pipe(
						Command.match({
							onSuccess: () => ScreenMessage.Done(),
							onFailure: (err) => ScreenMessage.Failed({ message: err.message }),
						}),
					),
				),
			SelectSession: ({ session }) =>
				$.evolve({ selectedSession: session, loadingEntries: true, error: null }).run(
					ListEntriesCmd.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						session,
						limit: 30,
					}).pipe(
						Command.match({
							onSuccess: (rows) =>
								ScreenMessage.EntriesLoaded({
									session,
									entries: rows
										.map(summarizeWireEntry)
										.filter((x): x is NonNullable<typeof x> => x !== null)
										.reverse(),
								}),
							onFailure: (err) => ScreenMessage.Failed({ message: err.message }),
						}),
					),
				),
			LoadEntries: ({ session }) =>
				$.evolve({ loadingEntries: true, error: null }).run(
					ListEntriesCmd.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						session,
						limit: 30,
					}).pipe(
						Command.match({
							onSuccess: (rows) =>
								ScreenMessage.EntriesLoaded({
									session,
									entries: rows
										.map(summarizeWireEntry)
										.filter((x): x is NonNullable<typeof x> => x !== null)
										.reverse(),
								}),
							onFailure: (err) => ScreenMessage.Failed({ message: err.message }),
						}),
					),
				),
			EntriesLoaded: ({ session, entries }) =>
				$.evolve({ selectedSession: session, entries, loadingEntries: false, error: null }),
			ShowEntry: ({ session, seq }) =>
				$.evolve({ error: null }).run(
					ShowEntryCmd.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						session,
						seq,
					}).pipe(
						Command.match({
							onSuccess: (reply) =>
								reply.ok
									? ScreenMessage.Done()
									: ScreenMessage.Failed({ message: reply.error ?? "Time-travel request failed." }),
							onFailure: (err) => ScreenMessage.Failed({ message: err.message }),
						}),
					),
				),
			Resume: ({ session }) =>
				$.evolve({ error: null }).run(
					ResumeInspector.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						...(session !== undefined ? { session } : {}),
					}).pipe(
						Command.match({
							onSuccess: (reply) =>
								reply.ok
									? ScreenMessage.Done()
									: ScreenMessage.Failed({ message: reply.error ?? "Resume request failed." }),
							onFailure: (err) => ScreenMessage.Failed({ message: err.message }),
						}),
					),
				),
			Clear: ({ session }) =>
				$.evolve({ error: null, entries: $.model.selectedSession === session ? [] : $.model.entries }).run(
					ClearSessionCmd.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						session,
					}).pipe(
						Command.match({
							onSuccess: () => ScreenMessage.Done(),
							onFailure: (err) => ScreenMessage.Failed({ message: err.message }),
						}),
					),
				),
			Done: () => $.evolve({ loadingEntries: false, error: null }),
			Failed: ({ message: msg }) => $.evolve({ loadingEntries: false, error: msg }),
		}),
	view: (h, model) =>
		h.div.class("eui-root eui-stack").attr("data-gap", "md").style({ padding: "var(--semantic-dimension-space-padding-large)", maxWidth: "960px", margin: "0 auto" }).children(
			matchChordQuery(h.queries.state, {
				loading: () => h.div.class("eui-loading-status").children("Loading Effect UI Inspector..."),
				unavailable: () =>
					h.div.class("eui-notice").attr("data-tone", "warning").children("Effect UI Inspector is not available."),
				failed: (err) =>
					h.div.class("eui-notice").attr("data-tone", "negative").children(err.message),
				ready: (snap) => {
					const { sessions, config } = snap.data;
					const canControl = snap.can.control === true;
					const activeSession =
						model.selectedSession !== null && sessions.some((s) => s.id === model.selectedSession)
							? model.selectedSession
							: (sessions.find((s) => s.connected)?.id ?? sessions[0]?.id ?? null);
					const pausedTarget = selectPausedSession(sessions, { preferredSessionId: activeSession });

					return h.div.class("eui-stack").attr("data-gap", "md").children(
						h.section.class("eui-card eui-stack").attr("data-gap", "sm").children(
							h.div.class("eui-title-row").children(
								h.div.class("eui-title-row-text").children(
									h.h1.class("eui-title-row-heading").children("Effect UI Inspector"),
									h.p.class("eui-title-row-description").children(
										"Per-island Effect UI telemetry & time-travel over /chord (mounted with inspect: false).",
									),
								),
								h.div.class("eui-row").attr("data-wrap", "").attr("data-gap", "xs").children(
									canControl
										? h.button
												.class("eui-btn")
												.attr("data-hierarchy", config.streamingEnabled ? "primary" : "secondary")
												.attr("data-size", "sm")
												.attr("type", "button")
												.on(
													"click",
													ScreenMessage.ToggleConfig({
														field: "streamingEnabled",
														value: !config.streamingEnabled,
													}),
												)
												.children(config.streamingEnabled ? "Streaming: ON" : "Enable Streaming")
										: h.span
												.class("eui-badge")
												.attr("data-tone", config.streamingEnabled ? "positive" : "warning")
												.children(config.streamingEnabled ? "Streaming: ON" : "Streaming: OFF"),
									canControl
										? h.button
												.class("eui-btn")
												.attr("data-hierarchy", config.dispatchAllowed ? "primary" : "ghost")
												.attr("data-size", "sm")
												.attr("type", "button")
												.on(
													"click",
													ScreenMessage.ToggleConfig({
														field: "dispatchAllowed",
														value: !config.dispatchAllowed,
													}),
												)
												.children(config.dispatchAllowed ? "Dispatch: Allowed" : "Dispatch: Off")
										: null,
									pausedTarget !== null && canControl
										? h.button
												.class("eui-btn")
												.attr("data-hierarchy", "primary")
												.attr("data-size", "sm")
												.attr("type", "button")
												.on("click", ScreenMessage.Resume({ session: pausedTarget.id }))
												.children(`Resume live (paused at #${String(pausedTarget.pausedAtSeq)})`)
										: null,
								),
							),
							!config.streamingEnabled
								? h.div.class("eui-notice").attr("data-tone", "info").children(
										"Streaming is off by default for privacy. Click Enable Streaming to stream live Effect UI WireEntries from mounted islands.",
									)
								: null,
							model.error !== null
								? h.div
										.class("eui-notice")
										.attr("data-tone", "negative")
										.attr("role", "alert")
										.children(model.error)
								: null,
						),

						h.section.class("eui-card eui-stack").attr("data-gap", "sm").children(
							h.div.class("eui-row").attr("data-justify", "between").children(
								h.h2.class("eui-title-row-heading").children(`Island Sessions (${String(sessions.length)})`),
								activeSession !== null
									? h.button
											.class("eui-btn")
											.attr("data-hierarchy", "secondary")
											.attr("data-size", "sm")
											.attr("type", "button")
											.disabled(model.loadingEntries)
											.on("click", ScreenMessage.LoadEntries({ session: activeSession }))
											.children(model.loadingEntries ? "Loading..." : "Load Timeline Entries")
									: null,
							),
							sessions.length === 0
								? h.p.class("eui-row-note").children(
										"No Effect UI islands mounted yet. Open any Effect UI view (such as Effect UI Studio) to see live island sessions appear here.",
									)
								: h.div.class("eui-row-list").children(
										...sessions.map((s) =>
											h.div.key(s.id).class("eui-value-row").children(
												h.button
													.class("eui-pick-row")
													.attr("type", "button")
													.attr("data-selected", activeSession === s.id ? "" : undefined)
													.on("click", ScreenMessage.SelectSession({ session: s.id }))
													.children(
														h.div.class("eui-row-main").children(
															h.span.class("eui-row-label").children(
																s.app !== null ? `${s.app} (${s.id})` : s.id,
															),
															h.span.class("eui-row-description").children(
																`${String(s.instanceCount)} instances · ${String(s.entryCount)} entries${s.pausedAtSeq !== null ? ` · paused @ #${String(s.pausedAtSeq)}` : ""}`,
															),
														),
														h.span
															.class("eui-badge")
															.attr("data-tone", s.connected ? "positive" : "warning")
															.children(s.connected ? "live" : "offline"),
													),
												canControl
													? h.button
															.class("eui-btn")
															.attr("data-hierarchy", "ghost")
															.attr("data-size", "sm")
															.attr("type", "button")
															.on("click", ScreenMessage.Clear({ session: s.id }))
															.children("Clear")
													: null,
											),
										),
									),
						),

						activeSession !== null && model.entries.length > 0
							? h.section.class("eui-card eui-stack").attr("data-gap", "sm").children(
									h.div.class("eui-row").attr("data-justify", "between").children(
										h.h2.class("eui-title-row-heading").children(
											`Recent WireEntries — ${activeSession}`,
										),
										h.span.class("eui-badge").attr("data-tone", "info").children(
											`${String(model.entries.length)} shown`,
										),
									),
									h.div.class("eui-row-list").children(
										...model.entries.map((entry) =>
											h.div.key(String(entry.seq)).class("eui-value-row").children(
												h.div.class("eui-row").attr("data-gap", "sm").children(
													h.span.class("eui-badge").children(`#${String(entry.seq)}`),
													h.span.class("eui-badge").attr("data-tone", "info").children(entry.tag),
													h.span.class("eui-row-label").attr("data-selectable", "").children(entry.detail),
												),
												canControl && (entry.tag === "Mounted" || entry.tag === "Update")
													? h.button
															.class("eui-btn")
															.attr("data-hierarchy", "secondary")
															.attr("data-size", "sm")
															.attr("type", "button")
															.on(
																"click",
																ScreenMessage.ShowEntry({
																	session: activeSession,
																	seq: entry.seq,
																}),
															)
															.children("Time-travel")
													: null,
											),
										),
									),
								)
							: null,
					);
				},
			}),
		),
});

const InspectorScreenView = effectView(InspectorScreen, { layer: inspectorLayer, inspect: false });
const InspectorSettingsView = effectView(InspectorSettings, { layer: inspectorLayer, inspect: false });

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(EffectUiDebugSinks, [createBrowserDevToolsSink]);

	thingPage(self, EffectUiInspector, {
		title: messages.message("inspectorTitle"),
		icon: MonitoringIcon,
		views: [
			{
				id: InspectorView,
				title: messages.message("inspectorView"),
				area: "main",
				component: InspectorScreenView,
			},
		],
		settings: {
			component: InspectorSettingsView,
		},
	});
});
