// Shared Effect UI queries, commands, and Settings/Status views for `igouss.effect-ui-devtools`.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import {
	ChordCommandErrorSchema,
	defineChordCommand,
	defineThingQuery,
	Elanor,
	matchQueryResult,
	PiChord,
	Ui,
} from "../../src/web/index.ts";
import {
	DEFAULT_INSPECTOR_CONFIG,
	EffectUiInspector,
	InspectorConfigSchema,
	type InspectorEntryFilter,
	InspectorEntryFilterSchema,
	InspectorSessionSummarySchema,
} from "./contract.ts";

export const INSPECTOR_READ = ["config", "sessions", "pausedAtSeq", "lastIngestedSeq"] as const;

export const ConfigSchema = InspectorConfigSchema;
export const SessionSummarySchema = InspectorSessionSummarySchema;

export const InspectorDataSchema = Schema.Struct({
	config: InspectorConfigSchema,
	sessions: Schema.Array(InspectorSessionSummarySchema),
	pausedAtSeq: Schema.NullOr(Schema.Number),
	lastIngestedSeq: Schema.Number,
});

export const EntrySummarySchema = Schema.Struct({
	seq: Schema.Number,
	at: Schema.Number,
	_tag: Schema.String,
	instance: Schema.optional(Schema.Number),
	path: Schema.optional(Schema.String),
	component: Schema.optional(Schema.Unknown),
	messageTag: Schema.optional(Schema.String),
});

export const InspectorQuery = defineThingQuery(EffectUiInspector, {
	name: "igouss.effect-ui-devtools/Inspector",
	read: INSPECTOR_READ,
	dataSchema: InspectorDataSchema,
	tickNames: ["read", "stream", "control"] as const,
});

export class ListSessionEntriesQuery extends Query.Service<ListSessionEntriesQuery>()(
	"igouss.effect-ui-devtools/ListSessionEntries",
	{
		args: {
			workspace: Schema.String,
			thing: Schema.String,
			session: Schema.String,
			filter: InspectorEntryFilterSchema,
		},
		success: Schema.Array(EntrySummarySchema),
		error: ChordCommandErrorSchema,
		staleTime: "2 seconds",
	},
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const chord = yield* PiChord;
			return ({ workspace, thing, session, filter }) =>
				chord.call(
					EffectUiInspector.contract,
					{
						workspace: workspace as WorkspaceId,
						thing: thing as ThingId,
					},
					{
						tick: "read",
						run: async (ref, ctx) => {
							const raw = await ref.listEntries(
								{ session, filter: filter as InspectorEntryFilter, limit: 50 },
								ctx,
							);
							return raw as unknown as ReadonlyArray<typeof EntrySummarySchema.Type>;
						},
					},
				);
		}),
	);
}

export const ConfigureInspectorCommand = defineChordCommand({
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

export const RequestInspectorControlCommand = defineChordCommand({
	name: "igouss.effect-ui-devtools/RequestControl",
	contract: EffectUiInspector.contract,
	tick: "control",
	args: {
		workspace: Schema.String,
		thing: Schema.String,
		session: Schema.String,
		kind: Schema.Literals(["show-entry", "resume"]),
		seq: Schema.optional(Schema.Number),
	},
	params: ({ workspace, thing }) => ({
		workspace: workspace as WorkspaceId,
		thing: thing as ThingId,
	}),
	run: (ref, args, ctx) =>
		ref.requestControl(
			{
				session: args.session,
				kind: args.kind,
				...(args.seq !== undefined ? { seq: args.seq } : {}),
			},
			ctx,
		),
});

export const ClearInspectorSessionCommand = defineChordCommand({
	name: "igouss.effect-ui-devtools/ClearSession",
	contract: EffectUiInspector.contract,
	tick: "control",
	args: {
		workspace: Schema.String,
		thing: Schema.String,
		session: Schema.String,
	},
	params: ({ workspace, thing }) => ({
		workspace: workspace as WorkspaceId,
		thing: thing as ThingId,
	}),
	invalidates: ({ workspace, thing, session }) => [
		ListSessionEntriesQuery.entry({ workspace, thing, session, filter: "all" }),
		ListSessionEntriesQuery.entry({ workspace, thing, session, filter: "messages" }),
		ListSessionEntriesQuery.entry({ workspace, thing, session, filter: "commands" }),
	],
	run: (ref, args, ctx) => ref.clearSession({ session: args.session }, ctx),
});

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

export const InspectorSettings = Html.component({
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

export const InspectorStatus = Html.component({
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

export const inspectorViewsLayer = Layer.mergeAll(
	InspectorQuery.layer,
	ListSessionEntriesQuery.layer,
	ConfigureInspectorCommand.layer,
	RequestInspectorControlCommand.layer,
	ClearInspectorSessionCommand.layer,
);
