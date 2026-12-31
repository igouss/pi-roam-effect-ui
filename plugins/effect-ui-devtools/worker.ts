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

export default defineFacet((_host, self) => {
	// TODO
});
