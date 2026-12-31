// Headless Effect UI testing harness (`igouss-effect-ui/testing`).
// Provides `makeTestPiLayer`, `makeTestPiChord`, mock platform services, and
// zero-mock `createDomainScene` wiring real `@alchemy.run/domain` aggregates,
// invariants, views, and typed rejections directly behind `HtmlScene`.

import type { Any as AnyAggregate } from "@alchemy.run/domain/Aggregate";
import type { Any as AnyView } from "@alchemy.run/domain/View";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Query from "effect/ui/Query";
import * as Scene from "effect/ui/testing/Scene";
import * as Story from "effect/ui/testing/Story";
import * as TestQuery from "effect/ui/testing/TestQuery";
import { PiChord } from "../chord.ts";
import {
	type AnyDomainThing,
	type DomainStoredRecord,
	type DomainThing,
	executeDomainCommand,
	foldDomainEvents,
} from "../domain/thing.ts";
import { createPortalRegistry, type PortalRegistry, PortalRegistryLayer } from "../portal.ts";
import { StandardQueriesLayer } from "../query.ts";
import type { PiPaneVisibility, PiViewport } from "../services/environment.ts";
import { type PiHost, PiHostLayer } from "../services/host.ts";
import type { PiI18n } from "../services/i18n.ts";
import type { PiLinks } from "../services/links.ts";
import type { PiRoute } from "../services/route.ts";
import type { PiSlots } from "../services/slots.ts";
import { getState, makeState, modifyState, updateState } from "../state.ts";
import { domainThingWeb } from "../web/domain-client.ts";
import { makeTestPiChord, type TestPiChord } from "./mock-chord.ts";
import {
	makeTestPiI18n,
	makeTestPiLinks,
	makeTestPiPaneVisibility,
	makeTestPiRoute,
	makeTestPiSlots,
	makeTestPiViewport,
	type TestPiI18n,
	type TestPiLinks,
	type TestPiPaneVisibility,
	type TestPiRoute,
	type TestPiSlots,
	type TestPiViewport,
} from "./mock-services.ts";

export { HtmlLocator, HtmlScene, Scene, Story, TestQuery };
export {
	makeTestPiChord,
	type TestMethodHandler,
	type TestPiChord,
} from "./mock-chord.ts";
export {
	makeTestPiI18n,
	makeTestPiLinks,
	makeTestPiPaneVisibility,
	makeTestPiRoute,
	makeTestPiSlots,
	makeTestPiViewport,
	type TestPiI18n,
	type TestPiLinks,
	type TestPiPaneVisibility,
	type TestPiRoute,
	type TestPiSlots,
	type TestPiViewport,
} from "./mock-services.ts";

export interface TestPiLayerResult {
	readonly chord: TestPiChord;
	readonly links: TestPiLinks;
	readonly slots: TestPiSlots;
	readonly i18n: TestPiI18n;
	readonly route: TestPiRoute<unknown>;
	readonly viewport: TestPiViewport;
	readonly paneVisibility: TestPiPaneVisibility;
	readonly portals: ReturnType<typeof createPortalRegistry>;
	readonly atomRegistry: AtomRegistry.AtomRegistry;
	readonly layer: Layer.Layer<
		| PiHost
		| PiChord
		| PiLinks
		| PiSlots
		| PiI18n
		| PiRoute
		| PiViewport
		| PiPaneVisibility
		| PortalRegistry
		| AtomRegistry.AtomRegistry
	>;
	readonly dispose: () => void;
}

export interface TestPiLayerOptions {
	readonly initialLanguage?: string | undefined;
	readonly initialNarrow?: boolean | undefined;
	readonly initialPaneShown?: boolean | undefined;
	readonly initialRoute?: unknown;
}

export function makeTestPiLayer(options?: TestPiLayerOptions): TestPiLayerResult {
	const chord = makeTestPiChord();
	const links = makeTestPiLinks();
	const slots = makeTestPiSlots();
	const i18n = makeTestPiI18n(options?.initialLanguage);
	const route = makeTestPiRoute<unknown>(options?.initialRoute);
	const viewport = makeTestPiViewport(options?.initialNarrow);
	const paneVisibility = makeTestPiPaneVisibility(options?.initialPaneShown);
	const portals = createPortalRegistry();
	const atomRegistry = AtomRegistry.make();

	const base = Layer.mergeAll(
		PiHostLayer({} as never),
		chord.layer,
		links.layer,
		slots.layer,
		i18n.layer,
		route.layer,
		viewport.layer,
		paneVisibility.layer,
		PortalRegistryLayer(portals),
		Layer.succeed(AtomRegistry.AtomRegistry, atomRegistry),
	);

	const layer = Layer.mergeAll(
		base,
		StandardQueriesLayer.pipe(Layer.provide(chord.layer)),
		Query.layer({ idleTimeToLive: "30 seconds" }),
	) as unknown as TestPiLayerResult["layer"];

	return {
		chord,
		links,
		slots,
		i18n,
		route,
		viewport,
		paneVisibility,
		portals,
		atomRegistry,
		layer,
		dispose: () => {
			portals.clear();
			atomRegistry.dispose();
		},
	};
}

export interface DomainTestHarness {
	readonly chord: TestPiChord;
	readonly getRecord: (thingId: string) => DomainStoredRecord;
	readonly getEvents: () => ReadonlyArray<{ readonly thingId: string; readonly event: unknown }>;
	readonly pushViewState: (thingId: string) => void;
	readonly layer: Layer.Layer<PiChord>;
	readonly invokeCommand: (
		thingId: string,
		cmdTag: string,
		args: unknown,
		options?: { readonly workspace?: string | undefined; readonly granted?: ReadonlyArray<string> | undefined },
	) => ReturnType<typeof executeDomainCommand>;
}

export interface DomainTestHarnessOptions {
	readonly workspace?: string | undefined;
	readonly thingId?: string | undefined;
	readonly initialEvents?: ReadonlyArray<unknown> | undefined;
	readonly initialRecord?: DomainStoredRecord | undefined;
	readonly grantedTicks?: ReadonlyArray<string> | undefined;
}

/**
 * Creates a zero-mock in-memory backend for a `DomainThing` wired directly to
 * `PiChord`, executing real `@alchemy.run/domain` `decide`, `invariants`,
 * `evolve`, and `View.evolve`. Pair with `domainThingWeb(domainThing).layer`
 * and `HtmlScene.make` for deterministic full-stack tests without Chromium.
 */
export function makeDomainTestHarness(
	domainThing: AnyDomainThing,
	options?: DomainTestHarnessOptions,
): DomainTestHarness {
	const workspace = (options?.workspace ?? "ws-test") as WorkspaceId;
	const defaultThingId = options?.thingId ?? "thing-test";
	const grantedTicks = options?.grantedTicks ?? domainThing.tickNames;
	const grantedMap: Record<string, boolean> = {};
	for (const tick of domainThing.tickNames) {
		grantedMap[tick] = grantedTicks.includes(tick);
	}

	const recordsRef = makeState<ReadonlyMap<string, DomainStoredRecord>>(new Map());
	const eventsRef = makeState<ReadonlyArray<{ readonly thingId: string; readonly event: unknown }>>([]);
	const listenersRef = makeState<ReadonlyMap<string, ReadonlySet<() => void>>>(new Map());

	const seedInitial = (): DomainStoredRecord => {
		if (options?.initialRecord !== undefined) return options.initialRecord;
		const empty = domainThing.makeEmptyRecord();
		if (options?.initialEvents !== undefined && options.initialEvents.length > 0) {
			return Effect.runSync(
				foldDomainEvents(domainThing, empty, defaultThingId, options.initialEvents, "seed-test"),
			);
		}
		return empty;
	};

	updateState(recordsRef, (map) => {
		const next = new Map(map);
		next.set(defaultThingId, seedInitial());
		return next;
	});

	const getRecord = (thingId: string): DomainStoredRecord =>
		getState(recordsRef).get(thingId) ?? domainThing.makeEmptyRecord();

	const notifyThing = (thingId: string): void => {
		const set = getState(listenersRef).get(thingId);
		if (set === undefined) return;
		for (const cb of [...set]) cb();
	};

	const invokeCommand: DomainTestHarness["invokeCommand"] = (thingId, cmdTag, args, callOpts) =>
		Effect.gen(function* () {
			const current = getRecord(thingId);
			const executed = yield* executeDomainCommand(domainThing, current, thingId, cmdTag, args, {
				thing: thingId as ThingId,
				workspace: (callOpts?.workspace ?? workspace) as WorkspaceId,
				caller: { kind: "person", name: "Test" },
				granted: callOpts?.granted ?? grantedTicks,
			});
			if (executed.outcome._tag === "Accepted" && executed.committedEvents.length > 0) {
				updateState(recordsRef, (map) => {
					const next = new Map(map);
					next.set(thingId, executed.nextRecord);
					return next;
				});
				updateState(eventsRef, (list) => [
					...list,
					...executed.committedEvents.map((event) => ({ thingId, event })),
				]);
				notifyThing(thingId);
			}
			return executed;
		});

	const baseChord = makeTestPiChord();
	const chordService = {
		...baseChord.service,
		watch: (_Type: unknown, params: { readonly thing?: string }, read: ReadonlyArray<string>) => {
			const thingId = params.thing ?? defaultThingId;
			return Stream.callback((queue) =>
				Effect.gen(function* () {
					const emit = () => {
						const record = getRecord(thingId);
						const data: Record<string, unknown> = {};
						for (const key of read) {
							data[key] = record.views[key];
						}
						Queue.offerUnsafe(queue, { data, can: { ...grantedMap } });
					};
					updateState(listenersRef, (map) => {
						const next = new Map(map);
						const set = new Set(next.get(thingId) ?? []);
						set.add(emit);
						next.set(thingId, set);
						return next;
					});
					emit();
					yield* Effect.addFinalizer(() =>
						Effect.sync(() => {
							updateState(listenersRef, (map) => {
								const existing = map.get(thingId);
								if (existing === undefined || !existing.has(emit)) return map;
								const next = new Map(map);
								const set = new Set(existing);
								set.delete(emit);
								next.set(thingId, set);
								return next;
							});
						}),
					);
				}),
			);
		},
		call: (
			_Type: unknown,
			params: { readonly thing?: string },
			callOptions: {
				readonly tick?: string | undefined;
				readonly run: (ref: unknown, ctx: unknown) => Promise<unknown> | unknown;
			},
		) => {
			const thingId = params.thing ?? defaultThingId;
			const fakeRef: Record<string, unknown> = {};
			for (const [cmdTag, cmdSpec] of Object.entries(domainThing.commands)) {
				fakeRef[cmdSpec.methodName] = async (args: unknown) => {
					const executed = await Effect.runPromise(invokeCommand(thingId, cmdTag, args));
					return executed.outcome;
				};
			}
			return Effect.tryPromise({
				try: async () => await callOptions.run(fakeRef, {}),
				catch: (error) => error as never,
			});
		},
	};

	const layer = Layer.succeed(PiChord, chordService as never);

	return {
		chord: baseChord,
		getRecord,
		getEvents: () => getState(eventsRef),
		pushViewState: (thingId) => notifyThing(thingId),
		layer,
		invokeCommand,
	};
}

/** Convenience helper to build the web Layer for a `DomainThing` over `makeDomainTestHarness`. */
export function makeDomainWebTestLayer<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top,
	IdField extends string,
>(domainThing: DomainThing<Agg, Views, TTick, InputSchema, IdField>, options?: DomainTestHarnessOptions) {
	const harness = makeDomainTestHarness(domainThing, options);
	const webClient = domainThingWeb(domainThing);
	const portals = createPortalRegistry();
	const atomRegistry = AtomRegistry.make();
	const layer = Layer.mergeAll(
		harness.layer,
		webClient.layer.pipe(Layer.provide(harness.layer)),
		PortalRegistryLayer(portals),
		Layer.succeed(AtomRegistry.AtomRegistry, atomRegistry),
		Query.layer({ idleTimeToLive: "30 seconds" }),
	);
	return { harness, webClient, portals, atomRegistry, layer };
}

/** Helper to avoid unused warning in consumers importing `modifyState`. */
export { modifyState };
