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
	InspectorView,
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
	success: PiJsonValueSchema,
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

const inspectorLayer = Layer.mergeAll(
	InspectorStateQuery.live,
	ConfigureInspector.live,
	ResumeInspector.live,
	ClearSessionCmd.live,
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
			loading: () => h.div.class("eui-note").children("Loading settings..."),
			unavailable: () => h.div.class("eui-note").children("Inspector unavailable."),
			failed: (err) => h.div.class("eui-error-line").children(err.message),
			ready: (snap) => {
				const cfg = snap.data.config;
				const editable = snap.can.control;
				const row = (
					label: string,
					field: "recordingEnabled" | "streamingEnabled" | "dispatchAllowed",
					checked: boolean,
				) =>
					h.label.class("eui-row").children(
						h.input
							.attr("type", "checkbox")
							.checked(checked)
							.disabled(!editable)
							.on("change", () => SettingsMessage.Toggle({ field, value: !checked })),
						h.span(label),
					);
				return h.div.class("eui-card eui-stack").children(
					h.h3("Inspector settings"),
					row("Record message log", "recordingEnabled", cfg.recordingEnabled),
					row("Stream frames to server inspector", "streamingEnabled", cfg.streamingEnabled),
					row("Allow agent & WebMCP dispatch", "dispatchAllowed", cfg.dispatchAllowed),
					model.error !== null ? h.div.class("eui-error-line").children(model.error) : null,
				);
			},
		}),
});

const ScreenMessage = UiSchema.TaggedEnum({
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
	model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
	message: ScreenMessage,
	queries: {
		state: {
			query: InspectorStateQuery,
			args: ({ props }) => ({ workspace: props.workspace, thing: props.thing }),
		},
	},
}).make({
	init: () => ({ error: null }),
	update: ($, message) =>
		ScreenMessage.match(message, {
			Resume: ({ session }) =>
				$.evolve({ error: null }).run(
					ResumeInspector.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						...(session !== undefined ? { session } : {}),
					}).pipe(
						Command.match({
							onSuccess: () => ScreenMessage.Done(),
							onFailure: (err) => ScreenMessage.Failed({ message: err.message }),
						}),
					),
				),
			Clear: ({ session }) =>
				$.evolve({ error: null }).run(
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
			Done: () => $.evolve({ error: null }),
			Failed: ({ message: msg }) => $.evolve({ error: msg }),
		}),
	view: (h, model) =>
		matchChordQuery(h.queries.state, {
			loading: () => h.div.class("eui-note").children("Loading Effect UI Inspector..."),
			unavailable: () => h.div.class("eui-note").children("Effect UI Inspector is not available."),
			failed: (err) => h.div.class("eui-error-line").children(err.message),
			ready: (snap) => {
				const { sessions, pausedAtSeq, config } = snap.data;
				return h.div.class("eui-card eui-stack").children(
					h.div.class("eui-row").children(
						h.h2("Effect UI Inspector"),
						pausedAtSeq !== null
							? h.button
									.class("eui-btn")
									.on("click", ScreenMessage.Resume({}))
									.children(`Resume live (paused at #${String(pausedAtSeq)})`)
							: null,
					),
					h.div
						.class("eui-note")
						.children(
							`Recording: ${config.recordingEnabled ? "on" : "off"} · Streaming: ${config.streamingEnabled ? "on" : "off"} · Dispatch: ${config.dispatchAllowed ? "allowed" : "disabled"}`,
						),
					model.error !== null ? h.div.class("eui-error-line").children(model.error) : null,
					sessions.length === 0
						? h.div.class("eui-note").children("No active Effect UI sessions recorded yet.")
						: h.div.class("eui-stack").children(
								...sessions.map((s) =>
									h.div.class("eui-row").children(
										h.span.attr("data-selectable", "").children(
											`${s.id} · ${String(s.instanceCount)} instances · ${String(s.entryCount)} entries${s.connected ? " · live" : ""}`,
										),
										snap.can.control
											? h.button
													.class("eui-btn")
													.on("click", ScreenMessage.Clear({ session: s.id }))
													.children("Clear")
											: null,
									),
								),
							),
				);
			},
		}),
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
