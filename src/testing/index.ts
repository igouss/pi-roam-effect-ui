// Minimal testing helpers delegating to Effect UI's native `HtmlScene` / `TestQuery`
// and Pi Roam's native `kindServer` / `withChordHost` — zero handwritten Chord mocks!

import type { AnyKind, Language, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Links, PageSlot, SlotHandle, SlotValue } from "@earendil-works/pi-roam/v1/web";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import type * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";
import {
	type DomainStoreSnapshot,
	executeDomainCommand,
	foldViewEvents,
} from "../domain/execute.ts";
import {
	CurrentThingCall,
	type DomainAggregateClass,
	type DomainAggregateStateOf,
	type DomainCommandFieldsOf,
	type DomainCommandRejectionOf,
	type DomainCommandReplyOf,
	type DomainCommandsOf,
	type DomainCommandTagOf,
	type DomainEventsOf,
	type DomainThingCarrier,
	type DomainViewClass,
	type DomainViewStateOf,
	type DomainViewsStateOf,
	domainMetaOf,
	type ThingCallInfo,
} from "../domain/types.ts";
import { PiLanguageAtom } from "../web/host-tier.ts";
import { PiPage, type PiPageService } from "../web/page.ts";
import { makePortalRegistry, PortalRegistry } from "../web/portal.ts";

export { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
export { Locator, Scene, Story, TestHost, TestQuery } from "effect/ui/testing";

export type TypedDomainExecutionResult<
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Cmd,
> =
	| {
			readonly _tag: "Accepted";
			readonly version: number;
			readonly state: DomainAggregateStateOf<Agg>;
			readonly views: DomainViewsStateOf<Views>;
			readonly events: ReadonlyArray<DomainEventsOf<Agg>>;
			readonly reply: DomainCommandReplyOf<Cmd>;
	  }
	| {
			readonly _tag: "Rejected";
			readonly rejection: DomainCommandRejectionOf<Cmd>;
	  };

/** Pure zero-mock in-memory test harness for a `DomainThing` with full command/view/event typing. */
export function makeDomainTestHarness<
	Agg extends DomainAggregateClass,
	Views extends Readonly<Record<string, DomainViewClass>>,
	Input extends Schema.Top,
	Events extends Readonly<Record<string, Schema.Top>>,
	IdField extends string,
	Ticks extends string,
	Name extends string,
>(
	domainThing: DomainThingCarrier<Agg, Views, Input, Events, IdField, Ticks, Name>,
	options?: {
		readonly workspace?: WorkspaceId | undefined;
		readonly thing?: ThingId | undefined;
		readonly input?: Input["Type"] | undefined;
		readonly nowUtc?: number | undefined;
	},
) {
	const meta = domainMetaOf(domainThing);
	const { aggregate, idField, views, initialEvents, commandMeta, storeVersion } = meta;
	const workspace = (options?.workspace ?? "ws-test") as WorkspaceId;
	const thing = (options?.thing ?? "thing-test") as ThingId;
	const startNow = options?.nowUtc ?? 1_700_000_000_000;
	const startAt = DateTime.makeUnsafe(startNow);

	const seedEvents =
		initialEvents !== undefined && options?.input !== undefined ? initialEvents(thing, options.input) : [];
	let initState = aggregate.definition.initial;
	for (let i = 0; i < seedEvents.length; i += 1) {
		const ev = seedEvents[i]!;
		const evolve = aggregate.definition.evolve[ev._tag] as
			| ((s: unknown, e: unknown, env: unknown) => unknown)
			| undefined;
		if (evolve !== undefined) {
			initState = evolve(initState, ev, {
				id: thing,
				stream: `${aggregate.aggregateName}/${thing}`,
				seq: i + 1,
				at: startAt,
				commandId: "",
				correlationId: "",
			});
		}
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

	const committedEvents: Array<DomainEventsOf<Agg>> = [...(seedEvents as ReadonlyArray<DomainEventsOf<Agg>>)];

	return {
		get snapshot(): DomainStoreSnapshot {
			return snapshot;
		},
		get state(): DomainAggregateStateOf<Agg> {
			return snapshot.state as DomainAggregateStateOf<Agg>;
		},
		get version(): number {
			return snapshot.version;
		},
		view<VKey extends keyof Views & string>(key: VKey): DomainViewStateOf<Views[VKey]> {
			return snapshot.views[key] as DomainViewStateOf<Views[VKey]>;
		},
		get events(): ReadonlyArray<DomainEventsOf<Agg>> {
			return committedEvents;
		},
		async dispatch<Tag extends DomainCommandTagOf<DomainCommandsOf<Agg>>>(
			commandTag: Tag,
			args: DomainCommandFieldsOf<Extract<DomainCommandsOf<Agg>, { readonly tag: Tag }>, IdField>,
			callOverrides?: Partial<ThingCallInfo>,
		): Promise<TypedDomainExecutionResult<Agg, Views, Extract<DomainCommandsOf<Agg>, { readonly tag: Tag }>>> {
			const cmdMeta = commandMeta.get(commandTag);
			if (cmdMeta === undefined) {
				throw new Error(`Unknown command "${commandTag}" on "${meta.name}"`);
			}
			const nowUtc = callOverrides?.nowUtc ?? startNow;
			const callInfo: ThingCallInfo = {
				workspace,
				thing,
				callerKind: callOverrides?.callerKind ?? "person",
				...(callOverrides?.person !== undefined ? { person: callOverrides.person } : {}),
				nowUtc,
			};
			const cmdInstance = new cmdMeta.cls({ ...(args as Record<string, unknown>), [idField]: thing });
			const result = await Effect.runPromise(
				executeDomainCommand<CurrentThingCall>(
					aggregate,
					views,
					snapshot,
					cmdMeta.cls,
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
				committedEvents.push(...(result.events as ReadonlyArray<DomainEventsOf<Agg>>));
			}
			return result as unknown as TypedDomainExecutionResult<
				Agg,
				Views,
				Extract<DomainCommandsOf<Agg>, { readonly tag: Tag }>
			>;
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
