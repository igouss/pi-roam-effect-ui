// Minimal testing helpers delegating to Effect UI's native `HtmlScene` / `TestQuery`
// and Pi Roam's native `kindServer` / `withChordHost` — zero handwritten Chord mocks!

import type { Language, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Links, PageSlot, SlotHandle, SlotValue } from "@earendil-works/pi-roam/v1/web";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import * as Query from "effect/ui/Query";
import {
	type DomainExecutionResult,
	type DomainStoreSnapshot,
	executeDomainCommand,
	foldViewEvents,
} from "../domain/execute.ts";
import {
	CurrentThingCall,
	type DomainThing,
	type ThingCallInfo,
} from "../domain/types.ts";
import { PiLanguageAtom } from "../web/host-tier.ts";
import { PiPage, type PiPageService } from "../web/page.ts";
import { makePortalRegistry, PortalRegistry } from "../web/portal.ts";

export { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
export { Locator, Scene, Story, TestHost, TestQuery } from "effect/ui/testing";

/** Pure zero-mock in-memory test harness for a `DomainThing`. */
export function makeDomainTestHarness(
	domainThing: DomainThing,
	options?: {
		readonly workspace?: WorkspaceId | undefined;
		readonly thing?: ThingId | undefined;
		readonly input?: unknown;
		readonly nowUtc?: number | undefined;
	},
) {
	const { aggregate, idField, views, initialEvents, commandMeta, storeVersion } = domainThing.domain;
	const workspace = (options?.workspace ?? "ws-test") as WorkspaceId;
	const thing = (options?.thing ?? "thing-test") as ThingId;
	const startNow = options?.nowUtc ?? 1_700_000_000_000;

	const seedEvents =
		initialEvents !== undefined && options?.input !== undefined ? initialEvents(thing, options.input) : [];
	let initState = aggregate.definition.initial;
	for (const ev of seedEvents) {
		const evolve = aggregate.definition.evolve[ev._tag];
		if (evolve !== undefined) initState = evolve(initState, ev);
	}
	const initViews: Record<string, unknown> = {};
	for (const [k, viewCls] of Object.entries(views)) {
		initViews[k] = foldViewEvents(aggregate, viewCls, viewCls.definition.initial, seedEvents, thing, 0, startNow);
	}

	let snapshot: DomainStoreSnapshot = {
		storeVersion,
		version: seedEvents.length,
		state: initState,
		views: initViews,
	};

	const committedEvents: Array<{ readonly _tag: string }> = [...seedEvents];

	return {
		get snapshot(): DomainStoreSnapshot {
			return snapshot;
		},
		get state(): unknown {
			return snapshot.state;
		},
		get version(): number {
			return snapshot.version;
		},
		view<K extends string>(key: K): unknown {
			return snapshot.views[key];
		},
		get events(): ReadonlyArray<{ readonly _tag: string }> {
			return committedEvents;
		},
		async dispatch(
			commandTag: string,
			args: Record<string, unknown>,
			callOverrides?: Partial<ThingCallInfo>,
		): Promise<DomainExecutionResult> {
			const meta = commandMeta.get(commandTag);
			if (meta === undefined) {
				throw new Error(`Unknown command "${commandTag}" on "${domainThing.domain.name}"`);
			}
			const nowUtc = callOverrides?.nowUtc ?? startNow;
			const callInfo: ThingCallInfo = {
				workspace,
				thing,
				callerKind: callOverrides?.callerKind ?? "person",
				...(callOverrides?.person !== undefined ? { person: callOverrides.person } : {}),
				nowUtc,
			};
			const cmdInstance = new meta.cls({ ...args, [idField]: thing });
			const result = await Effect.runPromise(
				executeDomainCommand<CurrentThingCall>(
					aggregate,
					views,
					snapshot,
					meta.cls,
					cmdInstance,
					thing,
					nowUtc,
				).pipe(Effect.provideService(CurrentThingCall, callInfo)),
			);
			if (result._tag === "Accepted") {
				snapshot = {
					storeVersion: snapshot.storeVersion,
					version: result.version,
					state: result.state,
					views: result.views,
				};
				committedEvents.push(...result.events);
			}
			return result;
		},
	};
}

/**
 * Minimal Effect UI test Layer providing `AtomRegistry`, `Query.Cache`,
 * `Reactivity`, `PiPage`, `PortalRegistry`, and Node-safe `MixedScheduler` for
 * headless `HtmlScene` + `TestQuery` component tests.
 */
export function makeTestPiLayer(options?: {
	readonly language?: Language | undefined;
	readonly links?: Partial<Links> | undefined;
}) {
	const registry = AtomRegistry.make();
	if (options?.language !== undefined) registry.set(PiLanguageAtom, options.language);

	const slots = new Map<string, { value: SlotValue; listeners: Set<() => void> }>();
	const pageService: PiPageService = {
		links: {
			href: options?.links?.href ?? (() => "#"),
			open: options?.links?.open ?? (() => {}),
			replace: options?.links?.replace ?? (() => {}),
		} as Links,
		route: undefined,
		slot: <T extends SlotValue>(slotDef: PageSlot<T>, part = ""): SlotHandle<T> => {
			const key = `${slotDef.name}:${part}`;
			let entry = slots.get(key);
			if (entry === undefined) {
				entry = { value: slotDef.initial, listeners: new Set() };
				slots.set(key, entry);
			}
			return {
				ready: () => true,
				read: () => entry!.value as T,
				set: (next) => {
					const val = typeof next === "function" ? (next as (b: T) => T)(entry!.value as T) : next;
					entry!.value = val;
					for (const l of entry!.listeners) l();
					return true;
				},
				subscribe: (fn) => {
					entry!.listeners.add(fn);
					return () => {
						entry!.listeners.delete(fn);
					};
				},
				remove: () => {
					entry!.value = slotDef.initial;
					for (const l of entry!.listeners) l();
				},
			};
		},
	};

	const cacheLayer = Query.layer({ idleTimeToLive: "0 millis" }).pipe(
		Layer.provideMerge(Reactivity.layer),
		Layer.provide(Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler())),
	);

	return Layer.mergeAll(
		Layer.succeed(AtomRegistry.AtomRegistry, registry),
		Layer.succeed(PiPage, pageService),
		Layer.succeed(PortalRegistry, makePortalRegistry()),
		Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler()),
		cacheLayer,
	);
}
