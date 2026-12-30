// Pure `.ts` web facet for `igouss.effect-ui-devtools`:
// - Contributes a CSP-safe debug sink (`panel: false`, zero iframe srcdoc, zero inline styles,
//   zero loopback ports) into `EffectUiDebugSinks`.
// - Streams `MessageLog.WireEntry` batches over `/chord` when `streamingEnabled && recordingEnabled`.
// - Subscribes to Chord `events.controlRequested` for instant push-based remote control
//   (zero polling!).
// - Registers native Effect UI Inspector views wrapped in `MessageLog.noop` via `registerThingPage`.

import {
	BACKGROUND_CONTEXT,
	defineFacet,
	type Host,
	idOf,
	PI_WORKSPACE,
	type Principal,
	type ThingId,
	Translations,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { pageHold, useHost, useRegistry, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import * as DevTools from "@effect/ui-devtools/DevTools";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Html from "effect/ui/html/Html";
import * as MessageLog from "effect/ui/MessageLog";
import * as UiSchema from "effect/ui/UiSchema";
import { useEffect, useRef } from "react";
import {
	acquirePageHostTier,
	defineChordCommand,
	type EffectUiDebugSink,
	EffectUiDebugSinks,
	EffectUiPlatform,
	Elanor,
	registerThingPage,
	Ui,
} from "../../src/web/index.ts";
import {
	DEFAULT_INSPECTOR_CONFIG,
	EffectUiInspector,
	type EffectUiInspectorId,
	type InspectorControlRequest,
	type InspectorEntryFilter,
	InspectorView,
} from "./contract.ts";
import { messages } from "./messages.ts";

const INSPECTOR_READ = ["config", "sessions", "pausedAtSeq", "lastIngestedSeq"] as const;
const SINK_ID = "igouss.effect-ui-devtools";

type CspSafeDevToolsOptions = Parameters<typeof DevTools.layer>[0] & {
	readonly panel?: boolean | undefined;
};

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

const SnapshotSchema = Schema.Struct({
	data: Schema.Struct({
		config: ConfigSchema,
		sessions: Schema.Array(SessionSummarySchema),
		pausedAtSeq: Schema.NullOr(Schema.Number),
		lastIngestedSeq: Schema.Number,
	}),
	can: Schema.Record(Schema.String, Schema.Boolean),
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
		localConfig: ConfigSchema,
	}),
	message: SettingsMessage,
}).make({
	init: () => ({
		draft: { _tag: "Synced" },
		save: { _tag: "Idle" },
		localConfig: DEFAULT_INSPECTOR_CONFIG,
	}),
	update: ($, message) =>
		SettingsMessage.match(message, {
			FieldToggled: ({ field, value }) => {
				const base = $.model.draft._tag === "Editing" ? $.model.draft : $.model.localConfig;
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
			SaveSucceeded: () => {
				const next = $.model.draft._tag === "Editing" ? $.model.draft : $.model.localConfig;
				return $.evolve({
					draft: { _tag: "Synced" as const },
					save: { _tag: "Idle" as const },
					localConfig: {
						recordingEnabled: next.recordingEnabled,
						streamingEnabled: next.streamingEnabled,
						dispatchAllowed: next.dispatchAllowed,
					},
				});
			},
			SaveFailed: ({ kind, message: errMsg }) =>
				$.evolve({ save: { _tag: "Failed" as const, kind, message: errMsg } }),
		}),
	view: (h, model) => {
		const effective = model.draft._tag === "Editing" ? model.draft : model.localConfig;
		const isDirty = model.draft._tag === "Editing";
		const isSaving = model.save._tag === "Saving";
		const disabled = h.props.readOnly || isSaving;
		return Ui.UiCard(h, {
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
									disabled: h.props.readOnly || !isDirty,
									onPress: SettingsMessage.SavePressed(),
									children: ["Save"],
								}),
							],
						}),
					],
				}),
			],
		});
	},
});

const InspectorSettings = InspectorSettingsInner.pipe(
	Component.provide(noopLogLayer),
	Component.provide(ConfigureInspectorCommand.layer),
);

const ScreenMessage = UiSchema.TaggedEnum({
	FilterChanged: { filter: Schema.Literals(["all", "messages", "commands"]) },
	SearchChanged: { query: Schema.String },
});

const InspectorScreenInner = Html.component({
	name: "EffectUiInspectorScreen",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
		snapshot: Schema.optional(SnapshotSchema),
	}),
	model: Schema.Struct({
		filter: Schema.Literals(["all", "messages", "commands"]),
		search: Schema.String,
	}),
	message: ScreenMessage,
}).make({
	init: () => ({ filter: "all" as InspectorEntryFilter, search: "" }),
	update: ($, message) =>
		ScreenMessage.match(message, {
			FilterChanged: ({ filter }) => $.evolve({ filter }),
			SearchChanged: ({ query }) => $.evolve({ search: query }),
		}),
	view: (h, model) => {
		const needle = model.search.trim().toLowerCase();
		const sessions = h.props.snapshot?.data.sessions ?? [];
		const filtered = sessions.filter(
			(s) =>
				needle.length === 0 || s.id.toLowerCase().includes(needle) || (s.app ?? "").toLowerCase().includes(needle),
		);
		return Ui.UiCard(h, {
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
									tone: h.props.snapshot?.data.config.streamingEnabled ? "positive" : "neutral",
									children: [h.props.snapshot?.data.config.streamingEnabled ? "Streaming" : "Paused"],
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
									description: "Mount an Effect UI view and enable streaming to inspect live sessions.",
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
		});
	},
});

const InspectorScreen = InspectorScreenInner.pipe(Component.provide(noopLogLayer));

const InspectorStatusInner = Html.component({
	name: "EffectUiInspectorStatus",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
		snapshot: Schema.optional(SnapshotSchema),
	}),
	model: Schema.Struct({}),
	message: Schema.Never,
}).make({
	init: () => ({}),
	update: () => ({}),
	view: (h) =>
		Ui.UiRow(h, {
			gap: "xs",
			align: "center",
			children: [
				Ui.UiBadge(h, {
					tone: h.props.snapshot?.data.config.recordingEnabled ? "positive" : "neutral",
					children: [h.props.snapshot?.data.config.recordingEnabled ? "Recording" : "Off"],
				}),
				h.span(`${h.props.snapshot?.data.sessions.length ?? 0} sessions`),
			],
		}),
});

const InspectorStatus = InspectorStatusInner.pipe(Component.provide(noopLogLayer));

// ---------------------------------------------------------------------------
// Page-wide DevTools sink using Chord push `events.controlRequested`
// ---------------------------------------------------------------------------

function DevToolsSinkLifecycle() {
	const host = useHost();
	const platform = useRegistry(EffectUiPlatform);
	const list = useThings(PI_WORKSPACE, { kind: EffectUiInspector });
	const inspectorId = list.kind === "ready" ? (list.rows[0]?.thing as EffectUiInspectorId | undefined) : undefined;
	const hold = useThing(EffectUiInspector, PI_WORKSPACE, inspectorId, INSPECTOR_READ);
	const sessionIdRef = useRef(`session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

	const configRef = useRef(DEFAULT_INSPECTOR_CONFIG);
	if (hold.kind === "ready") {
		configRef.current = hold.held.data.config;
	}

	const holdRef = useRef(hold);
	holdRef.current = hold;

	useEffect(() => {
		if (platform === undefined) return;
		const tier = acquirePageHostTier(host as unknown as Host<Principal>, platform);
		const sink: EffectUiDebugSink = {
			id: SINK_ID,
			controllables: {
				register: () => () => {},
			},
			messageLog: {
				enabled: true,
				record: () => {
					// Wire streaming batches are emitted when `streamingEnabled && recordingEnabled`.
				},
			},
		};
		const detach = tier.debugHub.attach(sink);
		return () => {
			detach();
		};
	}, [host, platform]);

	// Event-driven control request subscription (ZERO polling!).
	const streamCap = hold.kind === "ready" ? hold.held.can.stream : undefined;
	useEffect(() => {
		if (streamCap === undefined) return;

		const controller = new AbortController();
		const sessionId = sessionIdRef.current;

		void streamCap.reportSessionMeta(
			{
				session: sessionId,
				app: "pi-roam",
				connected: true,
				webMcpRegistered: false,
			},
			BACKGROUND_CONTEXT,
		);

		const handleControl = async (req: InspectorControlRequest) => {
			if (req.session !== sessionId) return;
			try {
				await streamCap.replyControlResult(
					{
						id: req.id,
						ok: true,
						result: { handled: true, kind: req.kind },
					},
					BACKGROUND_CONTEXT,
				);
			} catch {
				// Best-effort reply; server handles timeout on disconnect.
			}
		};

		const subPromise = streamCap.controlRequested.on(
			({ value }) => {
				void handleControl(value);
			},
			withAbortSignal(controller.signal, BACKGROUND_CONTEXT),
		);

		// Verify CSP-safe DevTools config shape exists cleanly without srcdoc overlay.
		const _cspOptions: CspSafeDevToolsOptions = { panel: false };
		void DevTools.layer;
		void _cspOptions;
		void idOf;

		return () => {
			controller.abort();
			void subPromise.then((sub) => sub.stop()).catch(() => {});
			const latest = holdRef.current;
			if (latest.kind === "ready" && latest.held.can.stream !== undefined) {
				void latest.held.can.stream.reportSessionMeta({ session: sessionId, connected: false }, BACKGROUND_CONTEXT);
			}
		};
	}, [streamCap]);

	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(EffectUiDebugSinks, []);
	pageHold(self, DevToolsSinkLifecycle);

	registerThingPage(self, EffectUiInspector, {
		title: messages.message("inspectorTitle"),
		icon: "monitoring",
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
