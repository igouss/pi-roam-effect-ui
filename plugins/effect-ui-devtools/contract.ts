// Shared contract for `igouss.effect-ui-devtools`: the seeded Global
// `EffectUiInspector` singleton, defined ONCE in `effect/Schema` and compiled
// to Chord JSON Schema via `toPiSchema(...)`.
// Control requests are pushed immediately over Chord `events.controlRequested`
// (zero client polling).

import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	type JsonValue,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
	unknown,
	viewer,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { toPiSchema } from "../../src/schema.ts";
import { messages } from "./messages.ts";
import { effectUiDevtoolsPlugin } from "./plugin.ts";

/** Wire-safe schema for arbitrary JSON payloads across Chord methods and tools. */
export const AnyJson = unknown() as unknown as import("@earendil-works/pi-roam/v1").Schema<JsonValue>;

// ---------------------------------------------------------------------------
// Single-source Effect Schemas -> compiled to Chord via `toPiSchema(...)`
// ---------------------------------------------------------------------------

export const InspectorConfigSchema = Schema.Struct({
	recordingEnabled: Schema.Boolean,
	streamingEnabled: Schema.Boolean,
	dispatchAllowed: Schema.Boolean,
});
export const InspectorConfig = toPiSchema(InspectorConfigSchema);
export type InspectorConfig = typeof InspectorConfigSchema.Type;

export const InspectorConfigPatchSchema = Schema.Struct({
	recordingEnabled: Schema.optional(Schema.Boolean),
	streamingEnabled: Schema.optional(Schema.Boolean),
	dispatchAllowed: Schema.optional(Schema.Boolean),
});
export const InspectorConfigPatch = toPiSchema(InspectorConfigPatchSchema);
export type InspectorConfigPatch = typeof InspectorConfigPatchSchema.Type;

export const InspectorSessionSummarySchema = Schema.Struct({
	id: Schema.String,
	app: Schema.NullOr(Schema.String),
	instanceCount: Schema.Number,
	entryCount: Schema.Number,
	lastIngestedSeq: Schema.Number,
	connected: Schema.Boolean,
	pausedAtSeq: Schema.NullOr(Schema.Number),
	webMcpRegistered: Schema.Boolean,
});
export const InspectorSessionSummary = toPiSchema(InspectorSessionSummarySchema);
export type InspectorSessionSummary = typeof InspectorSessionSummarySchema.Type;

export const InspectorControlKindSchema = Schema.Literals(["show-entry", "resume", "dispatch"]);
export const InspectorControlKind = toPiSchema(InspectorControlKindSchema);
export type InspectorControlKind = typeof InspectorControlKindSchema.Type;

export const InspectorControlRequestSchema = Schema.Struct({
	id: Schema.String,
	session: Schema.String,
	kind: InspectorControlKindSchema,
	seq: Schema.optional(Schema.Number),
	instance: Schema.optional(Schema.Number),
	messages: Schema.optional(Schema.Array(Schema.Unknown)),
	createdAt: Schema.Number,
});
export const InspectorControlRequest = toPiSchema(
	InspectorControlRequestSchema,
) as unknown as import("@earendil-works/pi-roam/v1").Schema<{
	readonly id: string;
	readonly session: string;
	readonly kind: InspectorControlKind;
	readonly seq?: number | undefined;
	readonly instance?: number | undefined;
	readonly messages?: ReadonlyArray<JsonValue> | undefined;
	readonly createdAt: number;
}>;
export type InspectorControlRequest = Static<typeof InspectorControlRequest>;

export const InspectorControlResultSchema = Schema.Struct({
	id: Schema.String,
	ok: Schema.Boolean,
	result: Schema.optional(Schema.Unknown),
	error: Schema.optional(Schema.String),
});
export const InspectorControlResult = toPiSchema(
	InspectorControlResultSchema,
) as unknown as import("@earendil-works/pi-roam/v1").Schema<{
	readonly id: string;
	readonly ok: boolean;
	readonly result?: JsonValue | undefined;
	readonly error?: string | undefined;
}>;
export type InspectorControlResult = Static<typeof InspectorControlResult>;

/** Entry filter accepted by `listEntries`. */
export const InspectorEntryFilter = oneOf("messages", "commands", "all");
export type InspectorEntryFilter = Static<typeof InspectorEntryFilter>;

/** JSON path segments for drilling into an entry or state subtree. */
export const InspectorPath = arr(union([str(), num()]));
export type InspectorPath = Static<typeof InspectorPath>;

/** Wire batch accepted by `ingestWireBatch`. */
export const IngestWireBatchInput = obj({
	session: str(),
	app: opt(str()),
	batch: arr(AnyJson),
});

/** Result returned by `ingestWireBatch`. */
export const IngestWireBatchResult = obj({
	acceptedCount: num(),
	lastIngestedSeq: num(),
});

/** View token for the primary Effect UI Inspector page view. */
export const InspectorView = effectUiDevtoolsPlugin.view("inspector");

/** Default inspector configuration (safe by default: no streaming, no dispatch). */
export const DEFAULT_INSPECTOR_CONFIG: InspectorConfig = {
	recordingEnabled: true,
	streamingEnabled: false,
	dispatchAllowed: false,
};

/**
 * Seeded Global singleton Thing backing `igouss.effect-ui-devtools`.
 * Control requests are pushed immediately via Chord `events.controlRequested`
 * (zero client polling).
 */
export const EffectUiInspector = effectUiDevtoolsPlugin.thing("inspector", {
	version: 2,
	input: obj({}),
	seed: { name: "Effect UI Inspector", input: {} },
	state: {
		config: InspectorConfig,
		sessions: arr(InspectorSessionSummary),
		pausedAtSeq: union([num(), nul()]),
		lastIngestedSeq: num(),
	},
	methods: {
		configure: method(InspectorConfigPatch, InspectorConfig),
		ingestWireBatch: method(IngestWireBatchInput, IngestWireBatchResult),
		clearSession: method(obj({ session: str() }), obj({ ok: bool() })),
		listSessions: method(obj({}), arr(InspectorSessionSummary)),
		listInstances: method(obj({ session: opt(str()) }), arr(AnyJson)),
		listEntries: method(
			obj({
				session: opt(str()),
				instance: opt(num()),
				filter: opt(InspectorEntryFilter),
				tag: opt(str()),
				after: opt(num()),
				limit: opt(num()),
			}),
			arr(AnyJson),
		),
		countEntries: method(obj({ session: opt(str()), instance: opt(num()) }), AnyJson),
		getEntry: method(obj({ session: opt(str()), seq: num(), path: opt(InspectorPath) }), AnyJson),
		getChain: method(obj({ session: opt(str()), seq: num() }), AnyJson),
		getState: method(
			obj({
				session: opt(str()),
				instance: num(),
				at: opt(num()),
				path: opt(InspectorPath),
			}),
			AnyJson,
		),
		diffState: method(obj({ session: opt(str()), seq: num(), from: opt(num()) }), arr(AnyJson)),
		findInstances: method(obj({ session: opt(str()), selector: str() }), AnyJson),
		getPicked: method(obj({ session: opt(str()) }), union([AnyJson, nul()])),
		requestControl: method(
			obj({
				session: opt(str()),
				kind: InspectorControlKind,
				seq: opt(num()),
				instance: opt(num()),
				messages: opt(arr(AnyJson)),
			}),
			AnyJson,
		),
		replyControlResult: method(InspectorControlResult, obj({ ok: bool() })),
		reportSessionMeta: method(
			obj({
				session: str(),
				app: opt(str()),
				connected: bool(),
				pausedAtSeq: opt(union([num(), nul()])),
				webMcpRegistered: opt(bool()),
				picked: opt(union([AnyJson, nul()])),
				instancesDom: opt(arr(AnyJson)),
			}),
			obj({ ok: bool() }),
		),
	},
	events: {
		controlRequested: InspectorControlRequest,
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			atLeast: viewer,
			gives: [
				"listSessions",
				"listInstances",
				"listEntries",
				"countEntries",
				"getEntry",
				"getChain",
				"getState",
				"diffState",
				"findInstances",
				"getPicked",
			],
		},
		stream: {
			label: messages.message("tickStream"),
			atLeast: viewer,
			gives: ["ingestWireBatch", "replyControlResult", "reportSessionMeta", "controlRequested"],
		},
		control: {
			label: messages.message("tickControl"),
			atLeast: { people: editor, agents: admin },
			gives: ["configure", "clearSession", "requestControl"],
		},
	},
});

/** Typed Thing id for `EffectUiInspector`. */
export type EffectUiInspectorId = IdOf<typeof EffectUiInspector>;

/** Schema for an `EffectUiInspector` Thing id. */
export const EffectUiInspectorId = str<EffectUiInspectorId>();
