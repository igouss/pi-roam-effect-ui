// Zero-mock in-memory backend harness for `@alchemy.run/domain` `DomainThing`s.
// Extracted from `src/testing/index.ts` and upgraded with `initialInput`,
// `getText`, `maxLength` / `check` enforcement, 3-way `base` merge, and
// reactive `[short]` `TextLog` watch notifications.

import type { Any as AnyAggregate } from "@alchemy.run/domain/Aggregate";
import type { Any as AnyView } from "@alchemy.run/domain/View";
import { invalid, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { PiChord } from "../chord.ts";
import {
	type AnyDomainThing,
	type CompiledDomainTextSpec,
	camelCaseTag,
	type DomainCommandInputFor,
	type DomainCommandOutcomeFor,
	type DomainCommandTagOf,
	type DomainEventOf,
	type DomainEventSpec,
	type DomainInputOf,
	type DomainInvariantViolation,
	type DomainRecordOf,
	type DomainStoredRecord,
	type DomainTextNameOf,
	type DomainTextSpec,
	type DomainTextsService,
	type DomainThing,
	type ExecutedDomainCommand,
	executeDomainCommand,
	foldDomainEvents,
	getThingCodecs,
} from "../domain/thing.ts";
import { PortalRegistryLive } from "../portal.ts";
import { getState, makeState, modifyState, updateState } from "../state.ts";
import { domainThingWeb } from "../web/domain-client.ts";
import { makeTestPiChord, type TestPiChord } from "./mock-chord.ts";

export interface DomainTestHarness<DT extends AnyDomainThing = AnyDomainThing> {
	readonly chord: TestPiChord;
	readonly getRecord: (thingId: string) => DomainRecordOf<DT>;
	readonly getText: (
		thingId: string,
		short: DomainTextNameOf<DT> | (string & {}),
	) => { readonly counter: number; readonly text: string };
	readonly getEvents: () => ReadonlyArray<{ readonly thingId: string; readonly event: DomainEventOf<DT> }>;
	readonly pushViewState: (thingId: string) => void;
	readonly layer: Layer.Layer<PiChord>;
	readonly invokeCommand: <Tag extends DomainCommandTagOf<DT["aggregate"]>>(
		thingId: string,
		cmdTag: Tag,
		args: DomainCommandInputFor<DT, Tag>,
		options?: { readonly workspace?: string | undefined; readonly granted?: ReadonlyArray<string> | undefined },
	) => Effect.Effect<
		ExecutedDomainCommand<DomainCommandOutcomeFor<DT, Tag>, DomainRecordOf<DT>, DomainEventOf<DT>>,
		DomainInvariantViolation
	>;
}

export interface DomainTestHarnessOptions<DT extends AnyDomainThing = AnyDomainThing> {
	readonly workspace?: string | undefined;
	readonly thingId?: string | undefined;
	readonly initialInput?: DomainInputOf<DT> | undefined;
	readonly initialEvents?: ReadonlyArray<DomainEventOf<DT>> | undefined;
	readonly initialRecord?: DomainRecordOf<DT> | undefined;
	readonly initialTexts?: Readonly<Record<string, string>> | undefined;
	readonly grantedTicks?: ReadonlyArray<string> | undefined;
}

/**
 * Applies a minimal 3-way merge of `base -> next` onto `current` by computing
 * the changed stretch between `base` and `next` and splicing it onto `current`.
 */
function threeWayMergeText(current: string, base: string, next: string): string {
	if (current === base) return next;
	if (next === base) return current;
	let prefix = 0;
	const minLen = Math.min(base.length, next.length);
	while (prefix < minLen && base.charCodeAt(prefix) === next.charCodeAt(prefix)) {
		prefix += 1;
	}
	let baseSuffix = base.length;
	let nextSuffix = next.length;
	while (
		baseSuffix > prefix &&
		nextSuffix > prefix &&
		base.charCodeAt(baseSuffix - 1) === next.charCodeAt(nextSuffix - 1)
	) {
		baseSuffix -= 1;
		nextSuffix -= 1;
	}
	const deleted = base.slice(prefix, baseSuffix);
	const inserted = next.slice(prefix, nextSuffix);
	if (deleted.length === 0) {
		// Insertion: append when base prefix matches end, else splice at offset (clamped).
		if (current.startsWith(base.slice(0, prefix))) {
			return current.slice(0, prefix) + inserted + current.slice(prefix);
		}
		const idx = Math.min(prefix, current.length);
		return current.slice(0, idx) + inserted + current.slice(idx);
	}
	const idx = current.indexOf(deleted);
	if (idx !== -1 && current.indexOf(deleted, idx + 1) === -1) {
		return current.slice(0, idx) + inserted + current.slice(idx + deleted.length);
	}
	return next;
}

/**
 * Creates a zero-mock in-memory backend for a `DomainThing` wired directly to
 * `PiChord`, executing real `@alchemy.run/domain` `decide`, `invariants`,
 * `evolve`, `View.evolve`, and collaborative `texts` semantics.
 */
export function makeDomainTestHarness<DT extends AnyDomainThing>(
	domainThing: DT,
	options?: DomainTestHarnessOptions<DT>,
): DomainTestHarness<DT> {
	const workspace = (options?.workspace ?? "ws-test") as WorkspaceId;
	const defaultThingId = options?.thingId ?? "thing-test";
	const grantedTicks = options?.grantedTicks ?? domainThing.tickNames;
	const grantedMap: Record<string, boolean> = {};
	for (const tick of domainThing.tickNames) {
		grantedMap[tick] = grantedTicks.includes(tick);
	}

	const recordsRef = makeState<ReadonlyMap<string, DomainStoredRecord>>(new Map());
	const textsRef = makeState<ReadonlyMap<string, { readonly counter: number; readonly text: string }>>(new Map());
	const eventsRef = makeState<ReadonlyArray<{ readonly thingId: string; readonly event: unknown }>>([]);
	const listenersRef = makeState<ReadonlyMap<string, ReadonlySet<() => void>>>(new Map());

	const decodedInput =
		options?.initialInput !== undefined ? getThingCodecs(domainThing).decodeInput(options.initialInput) : undefined;

	// Seed initial texts from `initialInput` (`initialFromInput`) first, then `initialTexts` overrides.
	updateState(textsRef, (map) => {
		const next = new Map(map);
		if (decodedInput !== undefined) {
			for (const rawSpec of Object.values(domainThing.texts ?? {})) {
				const spec = rawSpec as CompiledDomainTextSpec;
				if (spec.initialFromInput === undefined) continue;
				const seededText = spec.initialFromInput(decodedInput);
				if (seededText !== undefined) {
					next.set(`${defaultThingId}:${spec.short}`, { counter: 0, text: seededText });
				}
			}
		}
		if (options?.initialTexts !== undefined) {
			for (const [short, text] of Object.entries(options.initialTexts)) {
				next.set(`${defaultThingId}:${short}`, { counter: 0, text });
			}
		}
		return next;
	});

	const getTextEntry = (thingId: string, short: string) =>
		getState(textsRef).get(`${thingId}:${short}`) ?? { counter: 0, text: "" };

	const notifyThing = (thingId: string): void => {
		const set = getState(listenersRef).get(thingId);
		if (set === undefined) return;
		for (const cb of [...set]) cb();
	};

	const validateTextWrite = (short: string, nextText: string): void => {
		const spec = domainThing.texts[short] as CompiledDomainTextSpec | undefined;
		if (spec === undefined) return;
		if (spec.maxLength !== undefined && nextText.length > spec.maxLength) {
			throw invalid("args", `Text "${short}" exceeds maxLength ${spec.maxLength} (got ${nextText.length}).`);
		}
		if (spec.check !== undefined) {
			spec.check(nextText);
		}
	};

	const commitTextEntry = (
		thingId: string,
		short: string,
		nextText: string,
	): { readonly counter: number; readonly text: string } => {
		validateTextWrite(short, nextText);
		const nextEntry = modifyState(textsRef, (map) => {
			const prev = map.get(`${thingId}:${short}`) ?? { counter: 0, text: "" };
			const updated = { counter: prev.counter + 1, text: nextText };
			const next = new Map(map);
			next.set(`${thingId}:${short}`, updated);
			return [updated, next] as const;
		});
		notifyThing(thingId);
		return nextEntry;
	};

	const writeTextWithBase = (
		thingId: string,
		short: string,
		text: string,
		base?: string | undefined,
	): { readonly counter: number; readonly text: string } => {
		const current = getTextEntry(thingId, short).text;
		const resolved = base !== undefined ? threeWayMergeText(current, base, text) : text;
		return commitTextEntry(thingId, short, resolved);
	};

	const replaceTextEdits = (
		thingId: string,
		short: string,
		edits: ReadonlyArray<{ readonly old: string; readonly new: string }>,
	): { readonly counter: number; readonly text: string } => {
		let current = getTextEntry(thingId, short).text;
		for (const edit of edits) {
			const idx = current.indexOf(edit.old);
			if (idx === -1 || current.indexOf(edit.old, idx + 1) !== -1) {
				throw invalid("args", `Edit failed for "${edit.old}" on text "${short}".`);
			}
			current = current.slice(0, idx) + edit.new + current.slice(idx + edit.old.length);
		}
		return commitTextEntry(thingId, short, current);
	};

	const seedInitial = (): DomainStoredRecord => {
		if (options?.initialRecord !== undefined) return options.initialRecord;
		const empty = domainThing.makeEmptyRecord();
		if (options?.initialEvents !== undefined && options.initialEvents.length > 0) {
			return Effect.runSync(
				foldDomainEvents(domainThing, empty, defaultThingId, options.initialEvents, "seed-test"),
			);
		}
		if (decodedInput !== undefined && domainThing.initialEvents !== undefined) {
			const initial = domainThing.initialEvents(defaultThingId as never, decodedInput);
			if (initial.length > 0) {
				return Effect.runSync(foldDomainEvents(domainThing, empty, defaultThingId, initial, "seed-test"));
			}
		}
		return empty;
	};

	updateState(recordsRef, (map) => {
		const next = new Map(map);
		next.set(defaultThingId, seedInitial());
		return next;
	});

	const getRecord = (thingId: string): DomainRecordOf<DT> =>
		(getState(recordsRef).get(thingId) ?? domainThing.makeEmptyRecord()) as DomainRecordOf<DT>;

	const makeTextsService = (thingId: string): DomainTextsService => ({
		read: (short) => Effect.sync(() => getTextEntry(thingId, short)),
		setText: (short, text, setOpts) =>
			Effect.try({
				try: () => writeTextWithBase(thingId, short, text, setOpts?.base),
				catch: (error) => error as never,
			}),
		replace: (short, edits) =>
			Effect.try({
				try: () => replaceTextEdits(thingId, short, edits),
				catch: (error) => error as never,
			}),
		quote: () => Effect.succeed([]),
	});

	const invokeCommand = (
		thingId: string,
		cmdTag: string,
		args: unknown,
		callOpts?: { readonly workspace?: string | undefined; readonly granted?: ReadonlyArray<string> | undefined },
	) =>
		Effect.gen(function* () {
			const current = getRecord(thingId);
			const executed = yield* executeDomainCommand(
				domainThing,
				current,
				thingId,
				cmdTag,
				args,
				{
					thing: thingId as ThingId,
					workspace: (callOpts?.workspace ?? workspace) as WorkspaceId,
					caller: { kind: "person", name: "Test" },
					granted: callOpts?.granted ?? grantedTicks,
				},
				{ texts: makeTextsService(thingId) },
			);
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
				for (const ev of executed.committedEvents) {
					if (typeof ev !== "object" || ev === null || !("_tag" in ev)) continue;
					const tag = (ev as { readonly _tag?: unknown })._tag;
					if (typeof tag !== "string") continue;
					const camel = camelCaseTag(tag);
					const params = { workspace, thing: thingId } as never;
					if (tag in domainThing.events) {
						baseChord.controls.emitEvent(domainThing.contract, params, tag, ev);
					} else if (camel in domainThing.events) {
						baseChord.controls.emitEvent(domainThing.contract, params, camel, ev);
					}
				}
				notifyThing(thingId);
			}
			return executed;
		});

	const baseChord = makeTestPiChord();
	const chordService = {
		...baseChord.service,
		events: baseChord.service.events,
		watch: (_Type: unknown, params: { readonly thing?: string }, read: ReadonlyArray<string>) => {
			const thingId = params.thing ?? defaultThingId;
			return Stream.callback((queue) =>
				Effect.gen(function* () {
					const emit = () => {
						const record = getRecord(thingId);
						const data: Record<string, unknown> = {};
						for (const key of read) {
							if (key in (domainThing.texts ?? {})) {
								data[key] = {
									lineage: "test",
									first: 0,
									rows: [],
									counter: getTextEntry(thingId, key).counter,
								};
							} else {
								data[key] = record.views[key];
							}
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
			for (const rawSpec of Object.values(domainThing.texts ?? {})) {
				const spec = rawSpec as CompiledDomainTextSpec;
				if (!spec.exposeMethods) continue;
				fakeRef[spec.readMethodName] = async () => getTextEntry(thingId, spec.short);
				fakeRef[spec.writeMethodName] = async (args: { readonly text: string; readonly base?: string }) =>
					writeTextWithBase(thingId, spec.short, args.text, args.base);
				fakeRef[spec.editMethodName] = async (args: {
					readonly edits: ReadonlyArray<{ readonly old: string; readonly new: string }>;
				}) => replaceTextEdits(thingId, spec.short, args.edits);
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
		getText: (thingId, short) => getTextEntry(thingId, short),
		getEvents: () =>
			getState(eventsRef) as ReadonlyArray<{ readonly thingId: string; readonly event: DomainEventOf<DT> }>,
		pushViewState: (thingId) => notifyThing(thingId),
		layer,
		invokeCommand: invokeCommand as DomainTestHarness<DT>["invokeCommand"],
	};
}

/** Convenience helper to build the web Layer for a `DomainThing` over `makeDomainTestHarness`. */
export function makeDomainWebTestLayer<
	Agg extends AnyAggregate,
	Views extends Record<string, AnyView>,
	TTick extends string,
	InputSchema extends Schema.Top,
	IdField extends string,
	TTexts extends Record<string, DomainTextSpec<TTick, InputSchema["Type"]>> = Record<
		string,
		DomainTextSpec<TTick, InputSchema["Type"]>
	>,
	TEvents extends Record<string, DomainEventSpec<Schema.Top, TTick>> = Record<
		string,
		DomainEventSpec<Schema.Top, TTick>
	>,
>(
	domainThing: DomainThing<Agg, Views, TTick, InputSchema, IdField, TTexts, TEvents>,
	options?: DomainTestHarnessOptions<DomainThing<Agg, Views, TTick, InputSchema, IdField, TTexts, TEvents>>,
) {
	const harness = makeDomainTestHarness(domainThing, options);
	const webClient = domainThingWeb(domainThing);
	const queryCacheLayer = Query.layer({ idleTimeToLive: "30 seconds" }).pipe(Layer.provide(Reactivity.layer));
	const layer = Layer.mergeAll(
		harness.layer,
		webClient.layer.pipe(Layer.provide(harness.layer)),
		PortalRegistryLive,
		AtomRegistry.layer,
		Reactivity.layer,
		Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler()),
		queryCacheLayer,
	);
	return { harness, webClient, layer };
}
