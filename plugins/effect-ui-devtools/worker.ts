// Worker facet for `igouss.effect-ui-devtools`: exposes 13 native Pi Roam
// Code Mode tools (strictly kebab-case verbs) on `EffectUiInspector` using
// the shared `defineEffectTool` + `withWorkerThingEffect` helpers.

import {
	arr,
	type Ctx,
	defineFacet,
	described,
	type JsonValue,
	nul,
	num,
	obj,
	opt,
	type PiRoamPrincipal,
	type Schema as PiSchema,
	str,
	union,
	type WithTicks,
} from "@earendil-works/pi-roam/v1";
import { type KindTool, type SessionObjects, thingTools } from "@earendil-works/pi-roam/v1/worker/harness";
import * as Effect from "effect/Effect";
import { defineEffectTool, withWorkerThingEffect } from "../../src/worker/index.ts";
import {
	AnyJson,
	EffectUiInspector,
	EffectUiInspectorId,
	InspectorEntryFilter,
	InspectorPath,
	InspectorSessionSummary,
} from "./contract.ts";

/** Canonical kebab-case tool verbs registered by `igouss.effect-ui-devtools`. */
export const DEVTOOLS_TOOL_VERBS = [
	"list-sessions",
	"list-instances",
	"list-entries",
	"count-entries",
	"get-entry",
	"get-chain",
	"get-state",
	"diff-state",
	"find-instances",
	"get-picked",
	"show-entry",
	"resume",
	"dispatch",
] as const;

const SessionParam = opt(described(str(), "Effect UI session id from list-sessions. Defaults to newest connected."));
const ThingParam = opt(EffectUiInspectorId);

function callInspector<
	const Tick extends "read" | "control",
	Args extends { readonly thing?: EffectUiInspectorId | undefined },
>(
	session: SessionObjects,
	tick: Tick,
	spec: {
		readonly name: string;
		readonly description: string;
		readonly parameters: PiSchema<Args>;
		readonly output: PiSchema<JsonValue>;
		readonly run: (
			ref: WithTicks<typeof EffectUiInspector.contract, [Tick]>,
			args: Args,
			ctx: Ctx<PiRoamPrincipal>,
		) => Promise<unknown>;
	},
): KindTool {
	return defineEffectTool({
		name: spec.name,
		description: spec.description,
		parameters: spec.parameters,
		structuredOutputSchema: spec.output,
		replay: tick === "read" ? "safe" : "unsafe",
		session,
		execute: (args) =>
			withWorkerThingEffect(EffectUiInspector, args.thing, tick, (ref, ctx) => spec.run(ref, args, ctx)).pipe(
				Effect.map((result) => result as JsonValue),
			),
	});
}

function buildTools(session: SessionObjects): KindTool[] {
	return [
		callInspector(session, "read", {
			name: "list-sessions",
			description:
				"Lists recorded Effect UI sessions, their connection status, pause state, and WebMCP registration.",
			parameters: obj({ thing: ThingParam }),
			output: arr(InspectorSessionSummary) as unknown as PiSchema<JsonValue>,
			run: (ref, _args, ctx) => ref.listSessions({}, ctx),
		}),
		callInspector(session, "read", {
			name: "list-instances",
			description: "Lists component instances of an Effect UI session with their paths and Command run summaries.",
			parameters: obj({ thing: ThingParam, session: SessionParam }),
			output: arr(AnyJson) as unknown as PiSchema<JsonValue>,
			run: (ref, { session: s }, ctx) => ref.listInstances({ session: s }, ctx),
		}),
		callInspector(session, "read", {
			name: "list-entries",
			description:
				"Lists recorded Effect UI Wire entries without payloads, filtered by instance, category, tag, or seq.",
			parameters: obj({
				thing: ThingParam,
				session: SessionParam,
				instance: opt(num()),
				filter: opt(InspectorEntryFilter),
				tag: opt(str()),
				after: opt(num()),
				limit: opt(num()),
			}),
			output: arr(AnyJson) as unknown as PiSchema<JsonValue>,
			run: (ref, { session: s, instance, filter, tag, after, limit }, ctx) =>
				ref.listEntries({ session: s, instance, filter, tag, after, limit }, ctx),
		}),
		callInspector(session, "read", {
			name: "count-entries",
			description: "Counts recorded Effect UI entries by entry _tag and Update message _tag.",
			parameters: obj({ thing: ThingParam, session: SessionParam, instance: opt(num()) }),
			output: AnyJson,
			run: (ref, { session: s, instance }, ctx) => ref.countEntries({ session: s, instance }, ctx),
		}),
		callInspector(session, "read", {
			name: "get-entry",
			description:
				"Returns a single Effect UI entry as its Wire frame with redacted placeholders preserved verbatim.",
			parameters: obj({ thing: ThingParam, session: SessionParam, seq: num(), path: opt(InspectorPath) }),
			output: AnyJson,
			run: (ref, { session: s, seq, path }, ctx) => ref.getEntry({ session: s, seq, path }, ctx),
		}),
		callInspector(session, "read", {
			name: "get-chain",
			description:
				"Returns the causal chain (back links, forward links, and previous state) for an Effect UI entry.",
			parameters: obj({ thing: ThingParam, session: SessionParam, seq: num() }),
			output: AnyJson,
			run: (ref, { session: s, seq }, ctx) => ref.getChain({ session: s, seq }, ctx),
		}),
		callInspector(session, "read", {
			name: "get-state",
			description: "Returns an Effect UI instance's Wire Model and props now or at a specific seq.",
			parameters: obj({
				thing: ThingParam,
				session: SessionParam,
				instance: num(),
				at: opt(num()),
				path: opt(InspectorPath),
			}),
			output: AnyJson,
			run: (ref, { session: s, instance, at, path }, ctx) => ref.getState({ session: s, instance, at, path }, ctx),
		}),
		callInspector(session, "read", {
			name: "diff-state",
			description: "Diffs an Effect UI entry's Wire Model against its previous state entry or an explicit seq.",
			parameters: obj({ thing: ThingParam, session: SessionParam, seq: num(), from: opt(num()) }),
			output: arr(AnyJson) as unknown as PiSchema<JsonValue>,
			run: (ref, { session: s, seq, from }, ctx) => ref.diffState({ session: s, seq, from }, ctx),
		}),
		callInspector(session, "read", {
			name: "find-instances",
			description: "Finds Effect UI instances matching a selector, path fragment, or component name.",
			parameters: obj({ thing: ThingParam, session: SessionParam, selector: str() }),
			output: AnyJson,
			run: (ref, { session: s, selector }, ctx) => ref.findInstances({ session: s, selector }, ctx),
		}),
		callInspector(session, "read", {
			name: "get-picked",
			description: "Returns the last picked Effect UI instance in a session, or null before any pick.",
			parameters: obj({ thing: ThingParam, session: SessionParam }),
			output: union([AnyJson, nul()]) as unknown as PiSchema<JsonValue>,
			run: (ref, { session: s }, ctx) => ref.getPicked({ session: s }, ctx),
		}),
		callInspector(session, "control", {
			name: "show-entry",
			description: "Time-travels a connected Effect UI browser session to the state at seq.",
			parameters: obj({ thing: ThingParam, session: SessionParam, seq: num() }),
			output: AnyJson,
			run: (ref, { session: s, seq }, ctx) => ref.requestControl({ session: s, kind: "show-entry", seq }, ctx),
		}),
		callInspector(session, "control", {
			name: "resume",
			description: "Resumes the live Effect UI view on a paused browser session.",
			parameters: obj({ thing: ThingParam, session: SessionParam }),
			output: AnyJson,
			run: (ref, { session: s }, ctx) => ref.requestControl({ session: s, kind: "resume" }, ctx),
		}),
		callInspector(session, "control", {
			name: "dispatch",
			description:
				"Dispatches messages to an Effect UI instance when dispatch is explicitly enabled in Inspector settings.",
			parameters: obj({
				thing: ThingParam,
				session: SessionParam,
				instance: num(),
				messages: arr(AnyJson),
			}),
			output: AnyJson,
			run: (ref, { session: s, instance, messages }, ctx) =>
				ref.requestControl({ session: s, kind: "dispatch", instance, messages }, ctx),
		}),
	];
}

export default defineFacet((_host, self) => {
	thingTools(self, EffectUiInspector, {
		description:
			"Effect UI Inspector: read Wire frames, Model diffs, causal chains, and (when enabled) control mounted Effect UI sessions.",
		instructions:
			'Start with list-sessions and list-instances. Redacted values always appear as { "~redacted": true } placeholders. dispatch is refused unless explicitly enabled in Inspector settings.',
		tools: (objects) => buildTools(objects),
	});
});
