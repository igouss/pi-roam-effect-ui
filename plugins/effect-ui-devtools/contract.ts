// Contract for `igouss.effect-ui-devtools`: seeded Global `EffectUiInspector`
// singleton compiled 100% from `effect/Schema` via `toPiSchema(...)`.
// Control requests push immediately over Chord `events.controlRequested` (zero polling).

import {
	admin,
	editor,
	type IdOf,
	method,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import { PiJsonValueSchema, toPiSchema } from "../../src/schema.ts";
import { messages } from "./messages.ts";
import { effectUiDevtoolsPlugin } from "./plugin.ts";

export const InspectorConfigSchema = Schema.Struct({
	recordingEnabled: Schema.Boolean,
	streamingEnabled: Schema.Boolean,
	dispatchAllowed: Schema.Boolean,
});
export type InspectorConfig = typeof InspectorConfigSchema.Type;

export const InspectorConfigPatchSchema = Schema.Struct({
	recordingEnabled: Schema.optional(Schema.Boolean),
	streamingEnabled: Schema.optional(Schema.Boolean),
	dispatchAllowed: Schema.optional(Schema.Boolean),
});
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
export type InspectorSessionSummary = typeof InspectorSessionSummarySchema.Type;

/**
 * A session paired inseparably with its non-null `pausedAtSeq`, preventing UI or
 * server code from showing one session's paused sequence while resuming another.
 */
export interface PausedSessionTarget {
	readonly id: string;
	readonly pausedAtSeq: number;
}

/**
 * Selects the paused session to resume: prefers `preferredSessionId` when that
 * session is itself paused, otherwise falls back to the most recent paused
 * (and connected, when `connectedOnly` is true) session.
 */
export function selectPausedSession(
	sessions: ReadonlyArray<Pick<InspectorSessionSummary, "id" | "connected" | "pausedAtSeq">>,
	options?: {
		readonly preferredSessionId?: string | null | undefined;
		readonly connectedOnly?: boolean | undefined;
	},
): PausedSessionTarget | null {
	const connectedOnly = options?.connectedOnly === true;
	const isEligible = (
		s: Pick<InspectorSessionSummary, "id" | "connected" | "pausedAtSeq">,
	): s is PausedSessionTarget & { readonly connected: boolean } =>
		s.pausedAtSeq !== null && (!connectedOnly || s.connected);

	const preferred = options?.preferredSessionId;
	if (preferred !== undefined && preferred !== null) {
		const match = sessions.find((s) => s.id === preferred);
		if (match !== undefined && isEligible(match)) return { id: match.id, pausedAtSeq: match.pausedAtSeq };
	}
	const fallback = sessions.findLast(isEligible);
	return fallback !== undefined ? { id: fallback.id, pausedAtSeq: fallback.pausedAtSeq } : null;
}

export const InspectorControlKindSchema = Schema.Literals(["show-entry", "resume", "dispatch"]);
export type InspectorControlKind = typeof InspectorControlKindSchema.Type;

export const ShowEntryControlRequestSchema = Schema.Struct({
	id: Schema.String,
	session: Schema.String,
	kind: Schema.Literal("show-entry"),
	seq: Schema.Number,
	createdAt: Schema.Number,
});

export const ResumeControlRequestSchema = Schema.Struct({
	id: Schema.String,
	session: Schema.String,
	kind: Schema.Literal("resume"),
	createdAt: Schema.Number,
});

export const DispatchControlRequestSchema = Schema.Struct({
	id: Schema.String,
	session: Schema.String,
	kind: Schema.Literal("dispatch"),
	instance: Schema.Number,
	messages: Schema.Array(PiJsonValueSchema),
	createdAt: Schema.Number,
});

export const InspectorControlRequestSchema = Schema.Union([
	ShowEntryControlRequestSchema,
	ResumeControlRequestSchema,
	DispatchControlRequestSchema,
]);
export type InspectorControlRequest = typeof InspectorControlRequestSchema.Type;

export const InspectorControlResultSchema = Schema.Struct({
	id: Schema.String,
	ok: Schema.Boolean,
	result: Schema.optional(PiJsonValueSchema),
	error: Schema.optional(Schema.String),
});
export type InspectorControlResult = typeof InspectorControlResultSchema.Type;

export const InspectorEntryFilterSchema = Schema.Literals(["messages", "commands", "all"]);
export type InspectorEntryFilter = typeof InspectorEntryFilterSchema.Type;

export const InspectorPathSchema = Schema.Array(Schema.Union([Schema.String, Schema.Number]));
export type InspectorPath = typeof InspectorPathSchema.Type;

export const InspectorInstanceSchema = Schema.Struct({
	instance: Schema.Number,
	path: Schema.String,
	component: Schema.String,
	mounted: Schema.optional(Schema.Number),
	unmounted: Schema.optional(Schema.Number),
});
export type InspectorInstance = typeof InspectorInstanceSchema.Type;

export const InspectorReasonSchema = Schema.Literals([
	"interrupt",
	"switch",
	"unmount",
	"layer",
	"self",
	"ended",
	"server",
	"completed",
	"closed",
	"failed",
	"ready",
	"stopped",
]);
export type InspectorReason = typeof InspectorReasonSchema.Type;

export const InspectorSummarySchema = Schema.Struct({
	instance: Schema.Number,
	path: Schema.String,
	component: Schema.String,
	mounted: Schema.optional(Schema.Number),
	unmounted: Schema.optional(Schema.Number),
	parent: Schema.optional(Schema.Number),
	waiting: Schema.Number,
	running: Schema.Number,
	ended: Schema.Array(
		Schema.Struct({
			reason: InspectorReasonSchema,
			count: Schema.Number,
		}),
	),
	latest: Schema.optional(Schema.Number),
	below: Schema.Struct({
		instances: Schema.Number,
		failing: Schema.Number,
		running: Schema.Number,
	}),
});
export type InspectorSummary = typeof InspectorSummarySchema.Type;

export const InspectorLinkSchema = Schema.Struct({
	rel: Schema.Literals(["causedBy", "issued", "source", "started"]),
	seq: Schema.Number,
	index: Schema.optional(Schema.Number),
});
export type InspectorLink = typeof InspectorLinkSchema.Type;

export const InspectorChangeSchema = Schema.Struct({
	kind: Schema.Literals(["changed", "added", "removed", "unknown"]),
	path: InspectorPathSchema,
	before: Schema.optional(PiJsonValueSchema),
	after: Schema.optional(PiJsonValueSchema),
});
export type InspectorChange = typeof InspectorChangeSchema.Type;

export const IngestWireBatchInputSchema = Schema.Struct({
	session: Schema.String,
	app: Schema.optional(Schema.String),
	batch: Schema.Array(PiJsonValueSchema),
});

export const IngestWireBatchResultSchema = Schema.Struct({
	acceptedCount: Schema.Number,
	lastIngestedSeq: Schema.Number,
});

export const ListEntriesInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	instance: Schema.optional(Schema.Number),
	filter: Schema.optional(InspectorEntryFilterSchema),
	tag: Schema.optional(Schema.String),
	after: Schema.optional(Schema.Number),
	limit: Schema.optional(Schema.Number),
});

export const CountEntriesInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	instance: Schema.optional(Schema.Number),
});

export const CountEntriesResultSchema = Schema.Struct({
	total: Schema.Number,
	messages: Schema.Number,
	commands: Schema.Number,
});
export type CountEntriesResult = typeof CountEntriesResultSchema.Type;

export const GetChainResultSchema = Schema.Struct({
	seq: Schema.Number,
	back: Schema.Array(InspectorLinkSchema),
	forward: Schema.Array(InspectorLinkSchema),
});
export type GetChainResult = typeof GetChainResultSchema.Type;

export const GetEntryInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	seq: Schema.Number,
	path: Schema.optional(InspectorPathSchema),
});

export const GetChainInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	seq: Schema.Number,
});

export const GetStateInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	instance: Schema.Number,
	at: Schema.optional(Schema.Number),
	path: Schema.optional(InspectorPathSchema),
});

export const DiffStateInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	seq: Schema.Number,
	from: Schema.optional(Schema.Number),
});

export const FindInstancesInputSchema = Schema.Struct({
	session: Schema.optional(Schema.String),
	selector: Schema.String,
});

export const RequestControlInputSchema = Schema.Union([
	Schema.Struct({
		session: Schema.optional(Schema.String),
		kind: Schema.Literal("show-entry"),
		seq: Schema.Number,
	}),
	Schema.Struct({
		session: Schema.optional(Schema.String),
		kind: Schema.Literal("resume"),
	}),
	Schema.Struct({
		session: Schema.optional(Schema.String),
		kind: Schema.Literal("dispatch"),
		instance: Schema.Number,
		messages: Schema.Array(PiJsonValueSchema),
	}),
]);
export type RequestControlInput = typeof RequestControlInputSchema.Type;

export const ReportSessionMetaInputSchema = Schema.Struct({
	session: Schema.String,
	app: Schema.optional(Schema.String),
	connected: Schema.Boolean,
	pausedAtSeq: Schema.optional(Schema.NullOr(Schema.Number)),
	webMcpRegistered: Schema.optional(Schema.Boolean),
});

export const EmptyInputSchema = Schema.Struct({});
export const OkResultSchema = Schema.Struct({ ok: Schema.Boolean });
export const OptionalSessionInputSchema = Schema.Struct({ session: Schema.optional(Schema.String) });
export const RequiredSessionInputSchema = Schema.Struct({ session: Schema.String });

export const InspectorView = effectUiDevtoolsPlugin.view("inspector");

export const DEFAULT_INSPECTOR_CONFIG: InspectorConfig = {
	recordingEnabled: true,
	streamingEnabled: false,
	dispatchAllowed: false,
};

const AnyJsonPi = toPiSchema(PiJsonValueSchema);
const AnyJsonArrayPi = toPiSchema(Schema.Array(PiJsonValueSchema));
const SessionSummariesPi = toPiSchema(Schema.Array(InspectorSessionSummarySchema));
const InspectorInstancesPi = toPiSchema(Schema.Array(InspectorInstanceSchema));
const InspectorChangesPi = toPiSchema(Schema.Array(InspectorChangeSchema));
const InspectorSummariesPi = toPiSchema(Schema.Array(InspectorSummarySchema));

export const EffectUiInspector = effectUiDevtoolsPlugin.thing("inspector", {
	version: 2,
	input: toPiSchema(EmptyInputSchema),
	seed: { name: "Effect UI Inspector", input: {} },
	state: {
		config: toPiSchema(InspectorConfigSchema),
		sessions: SessionSummariesPi,
		pausedAtSeq: toPiSchema(Schema.NullOr(Schema.Number)),
		lastIngestedSeq: toPiSchema(Schema.Number),
	},
	methods: {
		configure: method(toPiSchema(InspectorConfigPatchSchema), toPiSchema(InspectorConfigSchema)),
		ingestWireBatch: method(toPiSchema(IngestWireBatchInputSchema), toPiSchema(IngestWireBatchResultSchema)),
		clearSession: method(toPiSchema(RequiredSessionInputSchema), toPiSchema(OkResultSchema)),
		listSessions: method(toPiSchema(EmptyInputSchema), SessionSummariesPi),
		listInstances: method(toPiSchema(OptionalSessionInputSchema), InspectorInstancesPi),
		listEntries: method(toPiSchema(ListEntriesInputSchema), AnyJsonArrayPi),
		countEntries: method(toPiSchema(CountEntriesInputSchema), toPiSchema(CountEntriesResultSchema)),
		getEntry: method(toPiSchema(GetEntryInputSchema), AnyJsonPi),
		getChain: method(toPiSchema(GetChainInputSchema), toPiSchema(GetChainResultSchema)),
		getState: method(toPiSchema(GetStateInputSchema), AnyJsonPi),
		diffState: method(toPiSchema(DiffStateInputSchema), InspectorChangesPi),
		findInstances: method(toPiSchema(FindInstancesInputSchema), InspectorSummariesPi),
		requestControl: method(toPiSchema(RequestControlInputSchema), toPiSchema(InspectorControlResultSchema)),
		replyControlResult: method(toPiSchema(InspectorControlResultSchema), toPiSchema(OkResultSchema)),
		reportSessionMeta: method(toPiSchema(ReportSessionMetaInputSchema), toPiSchema(OkResultSchema)),
	},
	events: {
		controlRequested: toPiSchema(InspectorControlRequestSchema),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			atLeast: viewer,
			gives: [
				"config",
				"sessions",
				"pausedAtSeq",
				"lastIngestedSeq",
				"listSessions",
				"listInstances",
				"listEntries",
				"countEntries",
				"getEntry",
				"getChain",
				"getState",
				"diffState",
				"findInstances",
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

export type EffectUiInspectorId = IdOf<typeof EffectUiInspector>;
export const EffectUiInspectorId = str<EffectUiInspectorId>();

/** Durable `thingValue` persisting the Inspector's toggle settings. */
export const InspectorConfigValue = effectUiDevtoolsPlugin.thingValue(EffectUiInspector, "inspector-config", {
	version: 1,
	schema: toPiSchema(InspectorConfigSchema),
	empty: DEFAULT_INSPECTOR_CONFIG,
});
