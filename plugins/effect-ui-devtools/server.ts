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

interface InspectorHost {
	readonly backendFor: (thing: ThingId, initialConfig?: InspectorConfig) => InspectorBackend;
	readonly retire: (thing: ThingId) => void;
	readonly stop: () => void;
}

const InspectorHostRegistry = effectUiDevtoolsPlugin.registry<InspectorHost | undefined, InspectorHost | undefined>(
	"host-registry",
	{ version: 1 },
);

const InspectorHostObject = effectUiDevtoolsPlugin.local("host", {
	version: 1,
	params: {},
	members: {},
});

function createInspectorHost(): InspectorHost {
	const backendsRef = makeState<ReadonlyMap<ThingId, InspectorBackend>>(new Map());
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
		stop: () => {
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
		},
	};
}

function pickInspectorHost(
	table: RegistryTable<InspectorHost | undefined>,
	{ report }: ComposeContext,
): InspectorHost | undefined {
	const [first, ...more] = table;
	if (more.length > 0) {
		report({
			message: "Only igouss.effect-ui-devtools serves its inspector host.",
			plugins: table.map(({ plugin }) => plugin),
		});
	}
	return first?.value;
}

function serveInspectorHost(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(InspectorHostRegistry, { compose: pickInspectorHost });
	host.serve(InspectorHostObject, (_params, self) => {
		const inspectorHost = createInspectorHost();
		self.contribute(InspectorHostRegistry, inspectorHost);
		self.onLive(async (ctx) => {
			ctx.abortSignal?.addEventListener("abort", () => inspectorHost.stop(), { once: true });
			await untilAborted(ctx);
		});
		self.open(
			async () => inspectorHost,
			(opened) => opened.stop(),
		);
		return {};
	});
	contribute(host, effectUiDevtoolsPlugin.id("host-held"), (self) => {
		void self.get(InspectorHostObject, {});
	});
}

export default defineFacet((host) => {
	serveInspectorHost(host);

	thingServer(host, EffectUiInspector, {
		values: [InspectorConfigValue],
		deleted: async (thing, _ctx) => {
			// Best-effort cleanup happens when host closes or retires backends.
			void thing;
		},
		implement: ({ self, thing }) => {
			const hostRef = self.registry(InspectorHostRegistry);
			const configValue = InspectorConfigValue.at(self, thing);
			const getBackend = (): InspectorBackend => {
				const liveHost = hostRef.value;
				if (liveHost === undefined) {
					throw invalid("args", "Effect UI Inspector host is restarting.", {
						message: messages.message("errSinkDetached"),
					});
				}
				return liveHost.backendFor(thing, configValue.value.value);
			};

			const snap = self.writable<InspectorStateSnapshot>({
				config: configValue.value.value,
				sessions: [],
				pausedAtSeq: null,
				lastIngestedSeq: 0,
			});
			const controlEvents = self.events<InspectorControlRequest>();

			self.onLive(async (ctx) => {
				const backend = hostRef.value?.backendFor(thing, configValue.value.value);
				if (backend === undefined) {
					await untilAborted(ctx);
					return;
				}
				backend.syncConfig(configValue.value.value);
				try {
					snap.set(backend.snapshot());
				} catch {
					// Attempt ended.
				}
				const unsubscribe = backend.subscribe(() => {
					try {
						snap.set(backend.snapshot());
					} catch {
						// Attempt ended.
					}
				});
				const unsubscribeControls = backend.subscribeControlRequests((request) => {
					try {
						controlEvents.emit(request);
					} catch {
						// Attempt ended.
					}
				});
				try {
					await untilAborted(ctx);
				} finally {
					unsubscribeControls();
					unsubscribe();
				}
			});

			self.on(configValue.value, ({ value }) => {
				const backend = hostRef.value?.backendFor(thing, value);
				backend?.syncConfig(value);
			});

			return {
				config: self.derive([configValue.value], ([cfg]) => cfg),
				sessions: self.derive([snap], ([s]) => s.sessions),
				pausedAtSeq: self.derive([snap], ([s]) => s.pausedAtSeq),
				lastIngestedSeq: self.derive([snap], ([s]) => s.lastIngestedSeq),
				configure: async (patch, ctx) => {
					const backend = getBackend();
					let next: InspectorConfig = { ...configValue.value.value };
					await configValue.update((current) => {
						next = {
							recordingEnabled: patch.recordingEnabled ?? current.recordingEnabled,
							streamingEnabled: patch.streamingEnabled ?? current.streamingEnabled,
							dispatchAllowed: patch.dispatchAllowed ?? current.dispatchAllowed,
						};
						return next;
					}, ctx);
					backend.syncConfig(next);
					return next;
				},
				ingestWireBatch: async (input) => getBackend().ingestWireBatch(input),
				clearSession: async ({ session }) => getBackend().clearSession(session),
				listSessions: async () => getBackend().listSessions(),
				listInstances: async ({ session }) => getBackend().listInstances(session),
				listEntries: async (input) => getBackend().listEntries(input),
				countEntries: async (input) => getBackend().countEntries(input),
				getEntry: async (input) => getBackend().getEntry(input),
				getChain: async (input) => getBackend().getChain(input),
				getState: async (input) => getBackend().getState(input),
				diffState: async (input) => getBackend().diffState(input),
				findInstances: async (input) => getBackend().findInstances(input),
				getPicked: async ({ session }) => getBackend().getPicked(session),
				requestControl: async (input) => getBackend().requestControl(input),
				replyControlResult: async (input) => getBackend().replyControlResult(input),
				reportSessionMeta: async (input) => getBackend().reportSessionMeta(input),
				controlRequested: () => controlEvents,
			};
		},
	});
});
