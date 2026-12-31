// Server facet for `igouss.effect-ui-devtools`: hosts the `@effect/ui-devtools`
// Inspector ring buffer, persists per-Thing config via `thingValue`, and manages
// live per-Thing telemetry backends inside a host-served `local` object.

import {
	type ComposeContext,
	contribute,
	defineFacet,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type RegistryTable,
	type ThingId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { makeState, modifyState, getState as readRefState } from "../../src/state.ts";
import {
	DEFAULT_INSPECTOR_CONFIG,
	EffectUiInspector,
	InspectorConfig,
	type InspectorControlRequest,
} from "./contract.ts";
import {
	createInspectorBackend,
	type InspectorBackend,
	type InspectorBackendOptions,
	type InspectorStateSnapshot,
} from "./inspector-backend.ts";
import { messages } from "./messages.ts";
import { effectUiDevtoolsPlugin } from "./plugin.ts";

export { createInspectorBackend, type InspectorBackend, type InspectorBackendOptions, type InspectorStateSnapshot };

/** Durable per-Thing configuration stored by Pi Roam's `thingValue`. */
export const InspectorConfigValue = effectUiDevtoolsPlugin.thingValue(EffectUiInspector, "config", {
	version: 1,
	schema: InspectorConfig,
	empty: DEFAULT_INSPECTOR_CONFIG,
});

// ---------------------------------------------------------------------------
// Host-served local runtime object (matching Pi Roam `plugins/terminals/host.ts`)
// ---------------------------------------------------------------------------

export interface InspectorHostService {
	readonly backendFor: (thing: ThingId, initialConfig?: InspectorConfig) => InspectorBackend;
	readonly retire: (thing: ThingId) => void;
}

/** Effect service owning the live per-Thing `InspectorBackend` map for a host lifetime. */
export class InspectorHost extends Context.Service<InspectorHost, InspectorHostService>()(
	"igouss.effect-ui-devtools/InspectorHost",
) {}

const InspectorHostRegistry = effectUiDevtoolsPlugin.registry<
	InspectorHostService | undefined,
	InspectorHostService | undefined
>("host-registry", { version: 1 });

/** `Scope`-managed layer owning all live `InspectorBackend` instances. */
export const InspectorHostLive: Layer.Layer<InspectorHost> = Layer.effect(
	InspectorHost,
	Effect.gen(function* () {
		const backendsRef = makeState<ReadonlyMap<ThingId, InspectorBackend>>(new Map());

		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				const all = modifyState(
					backendsRef,
					(map): readonly [readonly InspectorBackend[], ReadonlyMap<ThingId, InspectorBackend>] => [
						[...map.values()],
						new Map(),
					],
				);
				for (const backend of all) {
					backend.dispose();
				}
			}),
		);

		return {
			backendFor: (thing, initialConfig) => {
				const existing = readRefState(backendsRef).get(thing);
				if (existing !== undefined) return existing;
				const created = createInspectorBackend({ initialConfig });
				const kept = modifyState(
					backendsRef,
					(map): readonly [InspectorBackend, ReadonlyMap<ThingId, InspectorBackend>] => {
						const winner = map.get(thing);
						if (winner !== undefined) return [winner, map];
						const next = new Map(map);
						next.set(thing, created);
						return [created, next];
					},
				);
				if (kept !== created) {
					created.dispose();
				}
				return kept;
			},
			retire: (thing) => {
				const removed = modifyState(
					backendsRef,
					(map): readonly [InspectorBackend | undefined, ReadonlyMap<ThingId, InspectorBackend>] => {
						const found = map.get(thing);
						if (found === undefined) return [undefined, map];
						const next = new Map(map);
						next.delete(thing);
						return [found, next];
					},
				);
				removed?.dispose();
			},
		};
	}),
);

export default defineFacet((host) => {
	// TODO
});
