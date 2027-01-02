// Worker facet for `igouss.effect-ui-devtools`: 12 single-scope kebab-case
// Code Mode agent tools backed by `defineEffectTool` + `callWorkerThingMethod`
// (zero `any`, compile-time checked method signatures, automatic `forbidden` on missing ticks).

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import * as Schema from "effect/Schema";
import { PiJsonValueSchema } from "../../src/schema.ts";
import { callWorkerThingMethod, defineEffectTool } from "../../src/worker/index.ts";
import {
	CountEntriesInputSchema,
	CountEntriesResultSchema,
	DiffStateInputSchema,
	EffectUiInspector,
	EmptyInputSchema,
	FindInstancesInputSchema,
	GetChainInputSchema,
	GetChainResultSchema,
	GetEntryInputSchema,
	GetStateInputSchema,
	InspectorChangeSchema,
	InspectorControlResultSchema,
	InspectorInstanceSchema,
	InspectorSessionSummarySchema,
	InspectorSummarySchema,
	ListEntriesInputSchema,
	OptionalSessionInputSchema,
} from "./contract.ts";

const AnyJsonArray = Schema.Array(PiJsonValueSchema);

export default defineFacet((_host, self) => {
	thingTools(self, EffectUiInspector, {
		description: "Effect UI DevTools: inspect live Effect UI sessions, timeline entries, causal chains, state diffs, and time-travel.",
		tools: (objects) => [
			defineEffectTool({
				name: "list-sessions",
				description: "List Effect UI DevTools sessions currently known to the inspector.",
				input: EmptyInputSchema,
				output: Schema.Array(InspectorSessionSummarySchema),
				run: () => callWorkerThingMethod(EffectUiInspector, objects, {}, "listSessions", {}),
			}),
			defineEffectTool({
				name: "list-instances",
				description: "List mounted and historical Effect UI component instances in a session.",
				input: OptionalSessionInputSchema,
				output: Schema.Array(InspectorInstanceSchema),
				run: (input) => callWorkerThingMethod(EffectUiInspector, objects, {}, "listInstances", input),
			}),
			defineEffectTool({
				name: "list-entries",
				description: "List recorded Effect UI timeline WireEntry frames with optional filtering.",
				input: ListEntriesInputSchema,
				output: AnyJsonArray,
				run: (input) => callWorkerThingMethod(EffectUiInspector, objects, {}, "listEntries", input),
			}),
			defineEffectTool({
				name: "count-entries",
				description: "Count recorded Effect UI timeline entries by category.",
				input: CountEntriesInputSchema,
				output: CountEntriesResultSchema,
				run: (input) => callWorkerThingMethod(EffectUiInspector, objects, {}, "countEntries", input),
			}),
			defineEffectTool({
				name: "get-entry",
				description: "Fetch a single WireEntry by seq, optionally drilling down by JSON path.",
				input: GetEntryInputSchema,
				output: PiJsonValueSchema,
				run: (input) => callWorkerThingMethod(EffectUiInspector, objects, {}, "getEntry", input),
			}),
			defineEffectTool({
				name: "get-chain",
				description: "Return the causal chain (back and forward links) for a timeline entry seq.",
				input: GetChainInputSchema,
				output: GetChainResultSchema,
				run: (input) => callWorkerThingMethod(EffectUiInspector, objects, {}, "getChain", input),
			}),
			defineEffectTool({
				name: "get-state",
				description: "Inspect an Effect UI instance's Model state (latest or at a given seq).",
				input: GetStateInputSchema,
				output: PiJsonValueSchema,
				run: (input) => callWorkerThingMethod(EffectUiInspector, objects, {}, "getState", input),
			}),
			defineEffectTool({
				name: "diff-state",
				description: "Compute the Model diff at timeline entry seq (against its previous entry or `from`).",
				input: DiffStateInputSchema,
				output: Schema.Array(InspectorChangeSchema),
				run: (input) => callWorkerThingMethod(EffectUiInspector, objects, {}, "diffState", input),
			}),
			defineEffectTool({
				name: "find-instances",
				description: "Find Effect UI component instances matching a name or path substring.",
				input: FindInstancesInputSchema,
				output: Schema.Array(InspectorSummarySchema),
				run: (input) => callWorkerThingMethod(EffectUiInspector, objects, {}, "findInstances", input),
			}),
			defineEffectTool({
				name: "show-entry",
				description: "Time-travel pause the connected browser page at timeline entry seq.",
				input: Schema.Struct({
					session: Schema.optional(Schema.String),
					seq: Schema.Number,
				}),
				output: InspectorControlResultSchema,
				run: (input) =>
					callWorkerThingMethod(EffectUiInspector, objects, {}, "requestControl", {
						...input,
						kind: "show-entry" as const,
					}),
			}),
			defineEffectTool({
				name: "resume",
				description: "Resume live rendering on a time-travel-paused browser page.",
				input: OptionalSessionInputSchema,
				output: InspectorControlResultSchema,
				run: (input) =>
					callWorkerThingMethod(EffectUiInspector, objects, {}, "requestControl", {
						...input,
						kind: "resume" as const,
					}),
			}),
			defineEffectTool({
				name: "dispatch",
				description: "Dispatch messages to a mounted Effect UI instance (requires dispatchAllowed in settings).",
				input: Schema.Struct({
					session: Schema.optional(Schema.String),
					instance: Schema.Number,
					messages: Schema.Array(PiJsonValueSchema),
				}),
				output: InspectorControlResultSchema,
				run: (input) =>
					callWorkerThingMethod(EffectUiInspector, objects, {}, "requestControl", {
						...(input.session !== undefined ? { session: input.session } : {}),
						kind: "dispatch" as const,
						instance: input.instance,
						messages: input.messages,
					}),
			}),
		],
	});
});
