// Shared contract for `igouss.effect-ui-devtools`: the seeded Global
// `EffectUiInspector` singleton, defined 100% ONCE in `effect/Schema` and
// compiled to Chord JSON Schema via `toPiSchema(...)`.
// Control requests are pushed immediately over Chord `events.controlRequested`
// (zero client polling).

import {
	admin,
	editor,
	type IdOf,
	type JsonValue,
	method,
	type Schema as PiSchema,
	str,
	unknown,
	viewer,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { fromPiSchema, toPiSchema } from "../../src/schema.ts";
import { messages } from "./messages.ts";
import { effectUiDevtoolsPlugin } from "./plugin.ts";

/** Wire-safe schema for arbitrary JSON payloads across Chord methods and tools. */
export const AnyJson = unknown() as unknown as PiSchema<JsonValue>;

/** Lossless Effect Schema wrapping `AnyJson` (`JsonValue`) for single-source contracts. */
export const AnyJsonSchema = fromPiSchema(AnyJson, { identifier: "JsonValue" });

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
	messages: Schema.optional(Schema.Array(AnyJsonSchema)),
	createdAt: Schema.Number,
});
export const InspectorControlRequest = toPiSchema(InspectorControlRequestSchema);
export type InspectorControlRequest = typeof InspectorControlRequestSchema.Type;

export const InspectorControlResultSchema = Schema.Struct({
	id: Schema.String,
	ok: Schema.Boolean,
	result: Schema.optional(AnyJsonSchema),
	error: Schema.optional(Schema.String),
});
export const InspectorControlResult = toPiSchema(InspectorControlResultSchema);
export type InspectorControlResult = typeof InspectorControlResultSchema.Type;

/** Entry filter accepted by `listEntries` and UI queries. */
export const InspectorEntryFilterSchema = Schema.Literals(["messages", "commands", "all"]);
export const InspectorEntryFilter = toPiSchema(InspectorEntryFilterSchema);
export type InspectorEntryFilter = typeof InspectorEntryFilterSchema.Type;

/** JSON path segments for drilling into an entry or state subtree. */
export const InspectorPathSchema = Schema.Array(Schema.Union([Schema.String, Schema.Number]));
export const InspectorPath = toPiSchema(InspectorPathSchema);
export type InspectorPath = typeof InspectorPathSchema.Type;

const EmptyInputSchema = Schema.Struct({});
const OkResultSchema = Schema.Struct({ ok: Schema.Boolean });
const OptionalSessionInputSchema = Schema.Struct({ session: Schema.optional(Schema.String) });
const RequiredSessionInputSchema = Schema.Struct({ session: Schema.String });

/** Wire batch accepted by `ingestWireBatch`. */
export const IngestWireBatchInputSchema = Schema.Struct({
	session: Schema.String,
	app: Schema.optional(Schema.String),
	batch: Schema.Array(AnyJsonSchema),
});
export const IngestWireBatchInput = toPiSchema(IngestWireBatchInputSchema);

/** Result returned by `ingestWireBatch`. */
export const IngestWireBatchResultSchema = Schema.Struct({
	acceptedCount: Schema.Number,
	lastIngestedSeq: Schema.Number,
});
export const IngestWireBatchResult = toPiSchema(IngestWireBatchResultSchema);

const ListEntriesInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	instance: Schema.optional(Schema.Number),
	filter: Schema.optional(InspectorEntryFilterSchema),
	tag: Schema.optional(Schema.String),
	after: Schema.optional(Schema.Number),
	limit: Schema.optional(Schema.Number),
});

const CountEntriesInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	instance: Schema.optional(Schema.Number),
});

const GetEntryInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	seq: Schema.Number,
	path: Schema.optional(InspectorPathSchema),
});

const GetChainInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	seq: Schema.Number,
});

const GetStateInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	instance: Schema.Number,
	at: Schema.optional(Schema.Number),
	path: Schema.optional(InspectorPathSchema),
});

const DiffStateInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	seq: Schema.Number,
	from: Schema.optional(Schema.Number),
});

const FindInstancesInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	selector: Schema.String,
});

const RequestControlInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	kind: InspectorControlKindSchema,
	seq: Schema.optional(Schema.Number),
	instance: Schema.optional(Schema.Number),
	messages: Schema.optional(Schema.Array(AnyJsonSchema)),
});

const ReportSessionMetaInputSchema = Schema.Struct({
	session: Schema.String,
	app: Schema.optional(Schema.String),
	connected: Schema.Boolean,
	pausedAtSeq: Schema.optional(Schema.NullOr(Schema.Number)),
	webMcpRegistered: Schema.optional(Schema.Boolean),
	picked: Schema.optional(Schema.NullOr(AnyJsonSchema)),
	instancesDom: Schema.optional(Schema.Array(AnyJsonSchema)),
});

const EmptyInput = toPiSchema(EmptyInputSchema);
const OkResult = toPiSchema(OkResultSchema);
const OptionalSessionInput = toPiSchema(OptionalSessionInputSchema);
const AnyJsonArray = toPiSchema(Schema.Array(AnyJsonSchema));
const SessionSummaryArray = toPiSchema(Schema.Array(InspectorSessionSummarySchema));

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
	input: EmptyInput,
	seed: { name: "Effect UI Inspector", input: {} },
	state: {
		config: InspectorConfig,
		sessions: SessionSummaryArray,
		pausedAtSeq: toPiSchema(Schema.NullOr(Schema.Number)),
		lastIngestedSeq: toPiSchema(Schema.Number),
	},
	methods: {
		configure: method(InspectorConfigPatch, InspectorConfig),
		ingestWireBatch: method(IngestWireBatchInput, IngestWireBatchResult),
		clearSession: method(toPiSchema(RequiredSessionInputSchema), OkResult),
		listSessions: method(EmptyInput, SessionSummaryArray),
		listInstances: method(OptionalSessionInput, AnyJsonArray),
		listEntries: method(toPiSchema(ListEntriesInputSchema), AnyJsonArray),
		countEntries: method(toPiSchema(CountEntriesInputSchema), AnyJson),
		getEntry: method(toPiSchema(GetEntryInputSchema), AnyJson),
		getChain: method(toPiSchema(GetChainInputSchema), AnyJson),
		getState: method(toPiSchema(GetStateInputSchema), AnyJson),
		diffState: method(toPiSchema(DiffStateInputSchema), AnyJsonArray),
		findInstances: method(toPiSchema(FindInstancesInputSchema), AnyJson),
		getPicked: method(OptionalSessionInput, toPiSchema(Schema.NullOr(AnyJsonSchema))),
		requestControl: method(toPiSchema(RequestControlInputSchema), AnyJson),
		replyControlResult: method(InspectorControlResult, OkResult),
		reportSessionMeta: method(toPiSchema(ReportSessionMetaInputSchema), OkResult),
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
