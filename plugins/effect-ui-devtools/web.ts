// Pure `.ts` web facet for `igouss.effect-ui-devtools`:
// - Contributes the real CSP-safe browser DevTools sink directly into `EffectUiDebugSinks`
//   (eliminating the `syncSinks` detach race!)
// - Streams encoded `MessageLog.WireEntry` batches over `/chord` when `streamingEnabled && recordingEnabled`
// - Subscribes to Chord `events.controlRequested` for instant push-based time-travel, resume, and dispatch
// - Reads live hydrated `EffectUiInspector` state in every Inspector view via `defineThingQuery`

import {
	BACKGROUND_CONTEXT,
	defineFacet,
	PI_WORKSPACE,
	type ThingId,
	Translations,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { pageHold, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as MessageLog from "effect/ui/MessageLog";
import * as UiSchema from "effect/ui/UiSchema";
import { useEffect } from "react";
import {
	defineChordCommand,
	defineThingQuery,
	EffectUiDebugSinks,
	Elanor,
	matchQueryResult,
	registerThingPage,
	Ui,
} from "../../src/web/index.ts";
import {
	type BrowserDevToolsSinkController,
	createBrowserDevToolsSink,
	type InspectorStreamCapability,
} from "./browser-sink.ts";
import {
	DEFAULT_INSPECTOR_CONFIG,
	EffectUiInspector,
	type EffectUiInspectorId,
	type InspectorEntryFilter,
	InspectorView,
} from "./contract.ts";
import { messages } from "./messages.ts";

const INSPECTOR_READ = ["config", "sessions", "pausedAtSeq", "lastIngestedSeq"] as const;

const ConfigSchema = Schema.Struct({
	recordingEnabled: Schema.Boolean,
	streamingEnabled: Schema.Boolean,
	dispatchAllowed: Schema.Boolean,
});

const SessionSummarySchema = Schema.Struct({
	id: Schema.String,
	app: Schema.NullOr(Schema.String),
	instanceCount: Schema.Number,
	entryCount: Schema.Number,
	lastIngestedSeq: Schema.Number,
	connected: Schema.Boolean,
	pausedAtSeq: Schema.NullOr(Schema.Number),
	webMcpRegistered: Schema.Boolean,
});

const InspectorDataSchema = Schema.Struct({
	config: ConfigSchema,
	sessions: Schema.Array(SessionSummarySchema),
	pausedAtSeq: Schema.NullOr(Schema.Number),
	lastIngestedSeq: Schema.Number,
});

const InspectorQuery = defineThingQuery(EffectUiInspector, {
	name: "igouss.effect-ui-devtools/Inspector",
	read: INSPECTOR_READ,
	dataSchema: InspectorDataSchema,
	tickNames: ["read", "stream", "control"] as const,
});

const noopLogLayer = Layer.succeed(MessageLog.MessageLog, MessageLog.noop);

const SettingsDraft = Schema.Union([
	Schema.TaggedStruct("Synced", {}),
	Schema.TaggedStruct("Editing", {
		recordingEnabled: Schema.Boolean,
		streamingEnabled: Schema.Boolean,
		dispatchAllowed: Schema.Boolean,
	}),
]);

const SaveStatus = Schema.Union([
	Schema.TaggedStruct("Idle", {}),
	Schema.TaggedStruct("Saving", {}),
	Schema.TaggedStruct("Failed", {
		kind: Schema.Literals(["refused", "failed"]),
		message: Schema.String,
	}),
]);

const SettingsMessage = UiSchema.TaggedEnum({
	FieldToggled: {
		field: Schema.Literals(["recordingEnabled", "streamingEnabled", "dispatchAllowed"]),
		value: Schema.Boolean,
	},
	ResetDraft: {},
	SavePressed: {},
	SaveSucceeded: {},
	SaveFailed: {
		kind: Schema.Literals(["refused", "failed"]),
		message: Schema.String,
	},
});

const ConfigureInspectorCommand = defineChordCommand({
	name: "igouss.effect-ui-devtools/ConfigureInspector",
	contract: EffectUiInspector.contract,
	tick: "control",
	args: {
		workspace: Schema.String,
		thing: Schema.String,
		recordingEnabled: Schema.Boolean,
		streamingEnabled: Schema.Boolean,
		dispatchAllowed: Schema.Boolean,
	},
	params: ({ workspace, thing }) => ({
		workspace: workspace as WorkspaceId,
		thing: thing as ThingId,
	}),
	success: ConfigSchema,
	run: (ref, args, ctx) =>
		ref.configure(
			{
				recordingEnabled: args.recordingEnabled,
				streamingEnabled: args.streamingEnabled,
				dispatchAllowed: args.dispatchAllowed,
			},
			ctx,
		),
});

const InspectorSettingsInner = Html.component({
	name: "EffectUiInspectorSettings",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
		readOnly: Schema.Boolean,
	}),
	model: Schema.Struct({
		draft: SettingsDraft,
		save: SaveStatus,
	}),
	message: SettingsMessage,
	queries: {
		inspector: {
			query: InspectorQuery,
			args: ({ props }) => ({
				workspace: props.workspace as WorkspaceId,
				thing: props.thing as ThingId,
			}),
		},
	},
}).make({
	init: () => ({
		draft: { _tag: "Synced" },
		save: { _tag: "Idle" },
	}),
	update: ($, message) =>
		SettingsMessage.match(message, {
			FieldToggled: ({ field, value }) => {
				const live =
					$.queries.inspector._tag === "Success"
						? $.queries.inspector.value.data.config
						: DEFAULT_INSPECTOR_CONFIG;
				const base = $.model.draft._tag === "Editing" ? $.model.draft : live;
				return $.evolve({
					draft: {
						_tag: "Editing" as const,
						recordingEnabled: field === "recordingEnabled" ? value : base.recordingEnabled,
						streamingEnabled: field === "streamingEnabled" ? value : base.streamingEnabled,
						dispatchAllowed: field === "dispatchAllowed" ? value : base.dispatchAllowed,
					},
					save: { _tag: "Idle" as const },
				});
			},
			ResetDraft: () => $.evolve({ draft: { _tag: "Synced" as const }, save: { _tag: "Idle" as const } }),
			SavePressed: () => {
				if ($.model.draft._tag !== "Editing") return $;
				const next = $.model.draft;
				return $.evolve({ save: { _tag: "Saving" as const } }).run(
					ConfigureInspectorCommand.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						recordingEnabled: next.recordingEnabled,
						streamingEnabled: next.streamingEnabled,
						dispatchAllowed: next.dispatchAllowed,
					}).pipe(
						Command.match({
							onSuccess: () => SettingsMessage.SaveSucceeded(),
							onFailure: (error) =>
								SettingsMessage.SaveFailed({
									kind: error._tag === "ChordRefusedError" ? "refused" : "failed",
									message: error.message,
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
				$.evolve({ save: { _tag: "Failed" as const, kind, message: errMsg } }),
		}),
	view: (h, model) =>
		matchQueryResult(h.queries.inspector, {
			loading: () => h.div(Ui.UiLoadingStatus(h, { key: "inspector-settings", label: "Loading inspector..." })),
			unavailable: () => h.div(Ui.UiNotAvailable(h, { title: "Inspector not available." })),
			failed: (error) => h.div(Ui.UiErrorLine(h, { message: error.message })),
			ready: (snap) => {
				const effective = model.draft._tag === "Editing" ? model.draft : snap.data.config;
				const isDirty = model.draft._tag === "Editing";
				const isSaving = model.save._tag === "Saving";
				const disabled = h.props.readOnly || snap.can.control === false || isSaving;
				return h.div(
					Ui.UiCard(h, {
						selectable: true,
						children: [
							Ui.UiStack(h, {
								gap: "md",
								children: [
									Ui.UiRowHeading(h, { title: "Effect UI Inspector" }),
									Ui.UiSwitchRow(h, {
										label: "Recording",
										description: "Capture MessageLog wire entries on the server.",
										checked: effective.recordingEnabled,
										disabled,
										onToggle: (value) => SettingsMessage.FieldToggled({ field: "recordingEnabled", value }),
									}),
									Ui.UiSwitchRow(h, {
										label: "Live Streaming",
										description: "Stream wire entries from connected browser tabs.",
										checked: effective.streamingEnabled,
										disabled,
										onToggle: (value) => SettingsMessage.FieldToggled({ field: "streamingEnabled", value }),
									}),
									Ui.UiSwitchRow(h, {
										label: "Allow Dispatch",
										description: "Permit remote message dispatch from inspection tools.",
										checked: effective.dispatchAllowed,
										disabled,
										onToggle: (value) => SettingsMessage.FieldToggled({ field: "dispatchAllowed", value }),
									}),
									model.save._tag === "Failed"
										? Elanor.Notice(h, {
												semantic: "negative",
												title: model.save.kind === "refused" ? "Refused" : "Save failed",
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
												disabled: h.props.readOnly || snap.can.control === false || !isDirty,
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

const InspectorSettings = InspectorSettingsInner.pipe(Component.provide(noopLogLayer));

const ScreenMessage = UiSchema.TaggedEnum({
	FilterChanged: { filter: Schema.Literals(["all", "messages", "commands"]) },
	SearchChanged: { query: Schema.String },
});

const InspectorScreenInner = Html.component({
	name: "EffectUiInspectorScreen",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
	}),
	model: Schema.Struct({
		filter: Schema.Literals(["all", "messages", "commands"]),
		search: Schema.String,
	}),
	message: ScreenMessage,
	queries: {
		inspector: {
			query: InspectorQuery,
			args: ({ props }) => ({
				workspace: props.workspace as WorkspaceId,
				thing: props.thing as ThingId,
			}),
		},
	},
}).make({
	init: () => ({ filter: "all" as InspectorEntryFilter, search: "" }),
	update: ($, message) =>
		ScreenMessage.match(message, {
			FilterChanged: ({ filter }) => $.evolve({ filter }),
			SearchChanged: ({ query }) => $.evolve({ search: query }),
		}),
	view: (h, model) =>
		matchQueryResult(h.queries.inspector, {
			loading: () => h.div(Ui.UiLoadingStatus(h, { key: "inspector-screen", label: "Loading inspector..." })),
			unavailable: () => h.div(Ui.UiNotAvailable(h, { title: "Inspector not available." })),
			failed: (error) => h.div(Ui.UiErrorLine(h, { message: error.message })),
			ready: (snap) => {
				const needle = model.search.trim().toLowerCase();
				const filtered = snap.data.sessions.filter(
					(s) =>
						needle.length === 0 ||
						s.id.toLowerCase().includes(needle) ||
						(s.app ?? "").toLowerCase().includes(needle),
				);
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
											Ui.UiRowHeading(h, { title: "Effect UI Inspector" }),
											Ui.UiBadge(h, {
												tone: snap.data.config.streamingEnabled ? "positive" : "neutral",
												children: [snap.data.config.streamingEnabled ? "Streaming" : "Paused"],
											}),
										],
									}),
									Ui.UiSearchField(h, {
										value: model.search,
										placeholder: "Filter sessions...",
										clearLabel: "Clear",
										onChange: (query) => ScreenMessage.SearchChanged({ query }),
									}),
									filtered.length === 0
										? Elanor.EmptyState(h, {
												title: "No Effect UI sessions",
												description:
													"Mount an Effect UI view and enable streaming to inspect live sessions.",
											})
										: Ui.UiStack(h, {
												gap: "xs",
												children: filtered.map((s) =>
													h.div.key(s.id).children(
														Ui.UiRow(h, {
															justify: "between",
															align: "center",
															children: [
																h.span.attr("data-selectable", "").children(s.app ?? s.id),
																Ui.UiBadge(h, {
																	tone: s.connected ? "positive" : "neutral",
																	children: [`${s.entryCount} entries`],
																}),
															],
														}),
													),
												),
											}),
								],
							}),
						],
					}),
				);
			},
		}),
});

const InspectorScreen = InspectorScreenInner.pipe(Component.provide(noopLogLayer));

const InspectorStatusInner = Html.component({
	name: "EffectUiInspectorStatus",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
	}),
	model: Schema.Struct({}),
	message: Schema.Never,
	queries: {
		inspector: {
			query: InspectorQuery,
			args: ({ props }) => ({
				workspace: props.workspace as WorkspaceId,
				thing: props.thing as ThingId,
			}),
		},
	},
}).make({
	init: () => ({}),
	update: () => ({}),
	view: (h) =>
		matchQueryResult(h.queries.inspector, {
			loading: () => h.div(Ui.UiBadge(h, { tone: "neutral", children: ["Loading"] })),
			unavailable: () => h.div(Ui.UiBadge(h, { tone: "neutral", children: ["Unavailable"] })),
			failed: () => h.div(Ui.UiBadge(h, { tone: "negative", children: ["Error"] })),
			ready: (snap) =>
				Ui.UiRow(h, {
					gap: "xs",
					align: "center",
					children: [
						Ui.UiBadge(h, {
							tone: snap.data.config.recordingEnabled ? "positive" : "neutral",
							children: [snap.data.config.recordingEnabled ? "Recording" : "Off"],
						}),
						h.span(`${snap.data.sessions.length} sessions`),
					],
				}),
		}),
});

const InspectorStatus = InspectorStatusInner.pipe(Component.provide(noopLogLayer));

// ---------------------------------------------------------------------------
// Page-wide DevTools lifecycle syncing Chord `stream` cap into `browserSink`
// ---------------------------------------------------------------------------

function makeDevToolsSinkLifecycle(browserSink: BrowserDevToolsSinkController) {
	return function DevToolsSinkLifecycle() {
		const list = useThings(PI_WORKSPACE, { kind: EffectUiInspector });
		const inspectorId = list.kind === "ready" ? (list.rows[0]?.thing as EffectUiInspectorId | undefined) : undefined;
		const hold = useThing(EffectUiInspector, PI_WORKSPACE, inspectorId, INSPECTOR_READ);

		const config = hold.kind === "ready" ? hold.held.data.config : DEFAULT_INSPECTOR_CONFIG;
		const streamCap = hold.kind === "ready" ? hold.held.can.stream : undefined;

		const { setConnection, handleControl } = browserSink;
		useEffect(() => {
			setConnection({
				config,
				streamCap: streamCap as unknown as InspectorStreamCapability | undefined,
			});
		}, [config, streamCap, setConnection]);

		useEffect(() => {
			if (streamCap === undefined) return;
			const controller = new AbortController();
			const subPromise = streamCap.controlRequested.on(
				({ value }) => {
					void handleControl(value);
				},
				withAbortSignal(controller.signal, BACKGROUND_CONTEXT),
			);
			return () => {
				controller.abort();
				void subPromise.then((sub) => sub.stop()).catch(() => {});
			};
		}, [streamCap, handleControl]);

		return null;
	};
}

export default defineFacet((_host, self) => {
	const browserSink = createBrowserDevToolsSink();
	self.contribute(Translations, messages.translations);
	self.contribute(EffectUiDebugSinks, [browserSink.sink]);
	pageHold(self, makeDevToolsSinkLifecycle(browserSink));

	const inspectorLayer = Layer.mergeAll(InspectorQuery.layer, ConfigureInspectorCommand.layer);

	registerThingPage(self, EffectUiInspector, {
		title: messages.message("inspectorTitle"),
		icon: "monitoring",
		layer: inspectorLayer,
		views: [
			{
				id: InspectorView,
				title: messages.message("inspectorView"),
				area: "main",
				read: INSPECTOR_READ,
				component: InspectorScreen,
			},
		],
		settings: {
			read: INSPECTOR_READ,
			component: InspectorSettings,
		},
		status: {
			read: INSPECTOR_READ,
			component: InspectorStatus,
		},
	});
});
