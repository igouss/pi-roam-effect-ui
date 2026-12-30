// Worker facet for `igouss.effect-ui-devtools`: exposes 13 native Pi Roam
// Code Mode tools (strictly kebab-case verbs) on `EffectUiInspector`.
// Accepts an optional `thing` id or resolves the seeded singleton automatically via `inEffectAt`.

import {
	arr,
	type Ctx,
	defineFacet,
	described,
	invalid,
	nul,
	num,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	inEffectAt,
	type KindTool,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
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

async function resolveReadRef(
	here: SessionObjects["here"],
	thing: EffectUiInspectorId | undefined,
	ctx: Ctx<PiRoamPrincipal>,
) {
	if (thing !== undefined) {
		return await getThingWith(EffectUiInspector, thing, "read", ctx);
	}
	const found = await inEffectAt(here, undefined, EffectUiInspector, ctx);
	const narrowed = withTicks(found, "read");
	if (narrowed === undefined) {
		throw invalid("args", 'Effect UI Inspector "read" access is not granted here.');
	}
	return narrowed;
}

async function resolveControlRef(
	here: SessionObjects["here"],
	thing: EffectUiInspectorId | undefined,
	ctx: Ctx<PiRoamPrincipal>,
) {
	if (thing !== undefined) {
		return await getThingWith(EffectUiInspector, thing, "control", ctx);
	}
	const found = await inEffectAt(here, undefined, EffectUiInspector, ctx);
	const narrowed = withTicks(found, "control");
	if (narrowed === undefined) {
		throw invalid("args", 'Effect UI Inspector "control" access is not granted here.');
	}
	return narrowed;
}

function buildTools({ here }: SessionObjects): KindTool[] {
	const listSessions = defineTool({
		name: "list-sessions",
		description: "Lists recorded Effect UI sessions, their connection status, pause state, and WebMCP registration.",
		parameters: obj({ thing: ThingParam }),
		structuredOutputSchema: arr(InspectorSessionSummary),
		replay: "safe",
		execute: async ({ thing }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.listSessions({}, ctx);
				}, context),
			),
	});

	const listInstances = defineTool({
		name: "list-instances",
		description: "Lists component instances of an Effect UI session with their paths and Command run summaries.",
		parameters: obj({ thing: ThingParam, session: SessionParam }),
		structuredOutputSchema: arr(AnyJson),
		replay: "safe",
		execute: async ({ thing, session }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.listInstances({ session }, ctx);
				}, context),
			),
	});

	const listEntries = defineTool({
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
		structuredOutputSchema: arr(AnyJson),
		replay: "safe",
		execute: async ({ thing, session, instance, filter, tag, after, limit }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.listEntries({ session, instance, filter, tag, after, limit }, ctx);
				}, context),
			),
	});

	const countEntries = defineTool({
		name: "count-entries",
		description: "Counts recorded Effect UI entries by entry _tag and Update message _tag.",
		parameters: obj({ thing: ThingParam, session: SessionParam, instance: opt(num()) }),
		structuredOutputSchema: AnyJson,
		replay: "safe",
		execute: async ({ thing, session, instance }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.countEntries({ session, instance }, ctx);
				}, context),
			),
	});

	const getEntry = defineTool({
		name: "get-entry",
		description: "Returns a single Effect UI entry as its Wire frame with redacted placeholders preserved verbatim.",
		parameters: obj({ thing: ThingParam, session: SessionParam, seq: num(), path: opt(InspectorPath) }),
		structuredOutputSchema: AnyJson,
		replay: "safe",
		execute: async ({ thing, session, seq, path }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.getEntry({ session, seq, path }, ctx);
				}, context),
			),
	});

	const getChain = defineTool({
		name: "get-chain",
		description: "Returns the causal chain (back links, forward links, and previous state) for an Effect UI entry.",
		parameters: obj({ thing: ThingParam, session: SessionParam, seq: num() }),
		structuredOutputSchema: AnyJson,
		replay: "safe",
		execute: async ({ thing, session, seq }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.getChain({ session, seq }, ctx);
				}, context),
			),
	});

	const getState = defineTool({
		name: "get-state",
		description: "Returns an Effect UI instance's Wire Model and props now or at a specific seq.",
		parameters: obj({
			thing: ThingParam,
			session: SessionParam,
			instance: num(),
			at: opt(num()),
			path: opt(InspectorPath),
		}),
		structuredOutputSchema: AnyJson,
		replay: "safe",
		execute: async ({ thing, session, instance, at, path }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.getState({ session, instance, at, path }, ctx);
				}, context),
			),
	});

	const diffState = defineTool({
		name: "diff-state",
		description: "Diffs an Effect UI entry's Wire Model against its previous state entry or an explicit seq.",
		parameters: obj({ thing: ThingParam, session: SessionParam, seq: num(), from: opt(num()) }),
		structuredOutputSchema: arr(AnyJson),
		replay: "safe",
		execute: async ({ thing, session, seq, from }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.diffState({ session, seq, from }, ctx);
				}, context),
			),
	});

	const findInstances = defineTool({
		name: "find-instances",
		description: "Finds Effect UI instances matching a selector, path fragment, or component name.",
		parameters: obj({ thing: ThingParam, session: SessionParam, selector: str() }),
		structuredOutputSchema: AnyJson,
		replay: "safe",
		execute: async ({ thing, session, selector }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.findInstances({ session, selector }, ctx);
				}, context),
			),
	});

	const getPicked = defineTool({
		name: "get-picked",
		description: "Returns the last picked Effect UI instance in a session, or null before any pick.",
		parameters: obj({ thing: ThingParam, session: SessionParam }),
		structuredOutputSchema: union([AnyJson, nul()]),
		replay: "safe",
		execute: async ({ thing, session }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveReadRef(here, thing, ctx);
					return await ref.getPicked({ session }, ctx);
				}, context),
			),
	});

	const showEntry = defineTool({
		name: "show-entry",
		description: "Time-travels a connected Effect UI browser session to the state at seq.",
		parameters: obj({ thing: ThingParam, session: SessionParam, seq: num() }),
		structuredOutputSchema: AnyJson,
		replay: "unsafe",
		execute: async ({ thing, session, seq }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveControlRef(here, thing, ctx);
					return await ref.requestControl({ session, kind: "show-entry", seq }, ctx);
				}, context),
			),
	});

	const resume = defineTool({
		name: "resume",
		description: "Resumes the live Effect UI view on a paused browser session.",
		parameters: obj({ thing: ThingParam, session: SessionParam }),
		structuredOutputSchema: AnyJson,
		replay: "unsafe",
		execute: async ({ thing, session }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveControlRef(here, thing, ctx);
					return await ref.requestControl({ session, kind: "resume" }, ctx);
				}, context),
			),
	});

	const dispatch = defineTool({
		name: "dispatch",
		description:
			"Dispatches messages to an Effect UI instance when dispatch is explicitly enabled in Inspector settings.",
		parameters: obj({
			thing: ThingParam,
			session: SessionParam,
			instance: num(),
			messages: arr(AnyJson),
		}),
		structuredOutputSchema: AnyJson,
		replay: "unsafe",
		execute: async ({ thing, session, instance, messages }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await resolveControlRef(here, thing, ctx);
					return await ref.requestControl({ session, kind: "dispatch", instance, messages }, ctx);
				}, context),
			),
	});

	return [
		listSessions,
		listInstances,
		listEntries,
		countEntries,
		getEntry,
		getChain,
		getState,
		diffState,
		findInstances,
		getPicked,
		showEntry,
		resume,
		dispatch,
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
