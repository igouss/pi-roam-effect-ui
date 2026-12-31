// Server helpers wiring collaborative `ThingText` handles (`plugin.textServer`)
// and automatic `setRowFacts` publication into `serveDomainThing`.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	contribute,
	type EpochMs,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type Self,
	type TextAnchor,
	type TextReplacement,
	type ThingId,
	type ThingText,
	type ThingTextAt,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import * as Effect from "effect/Effect";
import type {
	AnyDomainThing,
	CompiledDomainTextSpec,
	DomainEventOf,
	DomainStateOf,
	DomainStoredRecord,
	DomainTextsService,
	DomainViewsStateOf,
} from "../domain/thing.ts";
import { classifyChordError } from "../errors.ts";
import { getState, makeState, modifyState, setState } from "../state.ts";

export interface DomainRowFacts {
	readonly attention?: "failed" | "needs-you" | "none" | "working" | undefined;
	readonly touchedAt?: EpochMs | undefined;
	readonly summary?: unknown;
}

export type DomainRowFactsHook<DT extends AnyDomainThing = AnyDomainThing> = (args: {
	readonly thing: ThingId;
	readonly version: number;
	readonly state: DomainStateOf<DT>;
	readonly views: Readonly<DomainViewsStateOf<DT>>;
	readonly events: ReadonlyArray<DomainEventOf<DT>>;
}) => DomainRowFacts | undefined;

export interface DomainTextServerEntry {
	readonly spec: CompiledDomainTextSpec;
	// biome-ignore lint/suspicious/noExplicitAny: dynamic ThingKind/short across compiled DomainThing
	readonly server: ThingText<any, string>;
}

/** Instantiates `plugin.textServer` for every text declared on `domainThing`. */
export function setupDomainTextServers(domainThing: AnyDomainThing): ReadonlyArray<DomainTextServerEntry> {
	const entries: Array<DomainTextServerEntry> = [];
	for (const spec of Object.values(domainThing.texts ?? {})) {
		const typedSpec = spec as CompiledDomainTextSpec;
		const server = domainThing.plugin.textServer(domainThing.kind, typedSpec.members, {
			...(typedSpec.maxLength !== undefined ? { maxLength: typedSpec.maxLength } : {}),
			...(typedSpec.check !== undefined ? { check: typedSpec.check } : {}),
		});
		entries.push({ spec: typedSpec, server });
	}
	return entries;
}

/** Seeds initial text state for every text declaring `initialFromInput` inside `making`. */
export async function seedDomainTextsOnMaking(
	entries: ReadonlyArray<DomainTextServerEntry>,
	decodedInput: unknown,
	thing: ThingId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	if (entries.length === 0) return;
	for (const { spec, server } of entries) {
		if (spec.initialFromInput === undefined) continue;
		const initial = spec.initialFromInput(decodedInput);
		if (initial !== undefined) {
			await server.start(thing, initial, ctx);
		}
	}
}

/**
 * Attaches all `ThingTextAt` handles inside `thingServer.implement`, spreads
 * their Chord members and optional `<short>ReadText`/`<short>WriteText`/`<short>EditText`
 * RPC handlers, and returns a factory producing a call-scoped `DomainTextsService`.
 */
export function attachDomainTextsInImplement(
	domainThing: AnyDomainThing,
	entries: ReadonlyArray<DomainTextServerEntry>,
	thingSelf: Self<PiRoamPrincipal>,
	thing: ThingId,
	caller: unknown,
): {
	readonly members: Record<string, unknown>;
	readonly makeService: ((ctx: Ctx<PiRoamPrincipal>) => DomainTextsService) | undefined;
} {
	const members: Record<string, unknown> = {};
	if (entries.length === 0) {
		return { members, makeService: undefined };
	}

	const handles = new Map<string, ThingTextAt<string>>();
	for (const { spec, server } of entries) {
		const at = server.at(thingSelf, thing as never, caller as never);
		handles.set(spec.short, at);
		Object.assign(members, at.members);

		if (spec.exposeMethods) {
			members[spec.readMethodName] = async (_args: unknown, ctx: Ctx<PiRoamPrincipal>) => at.read(ctx);
			members[spec.writeMethodName] = async (
				args: { readonly text: string; readonly base?: string | undefined },
				ctx: Ctx<PiRoamPrincipal>,
			) => at.setText(args.text, ctx, args.base !== undefined ? { base: args.base } : undefined);
			members[spec.editMethodName] = async (
				args: { readonly edits: ReadonlyArray<TextReplacement> },
				ctx: Ctx<PiRoamPrincipal>,
			) => at.replace(args.edits, ctx);
		}
	}

	const getHandle = (short: string): ThingTextAt<string> => {
		const found = handles.get(short);
		if (found === undefined) {
			throw new Error(`Unknown collaborative text "${short}" on "${domainThing.name}".`);
		}
		return found;
	};

	const makeService = (ctx: Ctx<PiRoamPrincipal>): DomainTextsService => ({
		read: (short) =>
			Effect.tryPromise({
				try: (signal) => getHandle(short).read(withAbortSignal(signal, ctx) as unknown as Ctx<PiRoamPrincipal>),
				catch: (error) => classifyChordError(error, { contract: `${domainThing.name}.${short}`, forCommand: true }),
			}),
		setText: (short, text, options) =>
			Effect.tryPromise({
				try: (signal) =>
					getHandle(short).setText(text, withAbortSignal(signal, ctx) as unknown as Ctx<PiRoamPrincipal>, options),
				catch: (error) => classifyChordError(error, { contract: `${domainThing.name}.${short}`, forCommand: true }),
			}),
		replace: (short, edits) =>
			Effect.tryPromise({
				try: (signal) =>
					getHandle(short).replace(edits, withAbortSignal(signal, ctx) as unknown as Ctx<PiRoamPrincipal>),
				catch: (error) => classifyChordError(error, { contract: `${domainThing.name}.${short}`, forCommand: true }),
			}),
		quote: (short, anchors: ReadonlyArray<TextAnchor>) =>
			Effect.tryPromise({
				try: (signal) =>
					getHandle(short).quote(anchors, withAbortSignal(signal, ctx) as unknown as Ctx<PiRoamPrincipal>),
				catch: (error) => classifyChordError(error, { contract: `${domainThing.name}.${short}`, forCommand: true }),
			}),
	});

	return { members, makeService };
}

type ThingsRefState = { readonly _tag: "Unopened" } | { readonly _tag: "Live"; readonly ref: Reference<typeof Things> };

interface RowFactsPayload {
	readonly row: ThingId;
	readonly attention?: "failed" | "needs-you" | "none" | "working" | undefined;
	readonly touchedAt?: EpochMs | undefined;
	readonly summary?: unknown;
}

interface PendingRowFacts {
	readonly payload: RowFactsPayload;
	readonly ctx: Ctx<PiRoamPrincipal> | undefined;
}

/**
 * Holds one host-lifetime `Things` reference via `contribute(...)` and publishes
 * derived `DomainRowFacts` with **latest-wins coalescing** per `thing` via an
 * Effect fiber (intermediate stale bursts coalesce instead of chaining N RPCs).
 */
export function createRowFactsPublisher<DT extends AnyDomainThing = AnyDomainThing>(
	host: FacetHost<PiRoamPrincipal>,
	domainThing: DT,
	hook: DomainRowFactsHook<DT> | undefined,
):
	| ((thing: ThingId, record: DomainStoredRecord, events: ReadonlyArray<unknown>, ctx?: Ctx<PiRoamPrincipal>) => void)
	| undefined {
	if (hook === undefined) return undefined;

	const thingsState = makeState<ThingsRefState>({ _tag: "Unopened" });
	contribute(host, domainThing.plugin.id(`${domainThing.name}-facts`), (factsSelf) => {
		const ref = factsSelf.get(Things, {});
		setState(thingsState, { _tag: "Live", ref });
		factsSelf.open(
			async () => ref,
			async (opened) => {
				modifyState(thingsState, (prev): readonly [undefined, ThingsRefState] =>
					prev._tag === "Live" && prev.ref === opened ? [undefined, { _tag: "Unopened" }] : [undefined, prev],
				);
			},
		);
	});

	// Map presence means a drain fiber is active for `thing`; `queued` holds the latest coalesced update.
	const mailboxRef = makeState<ReadonlyMap<ThingId, { readonly queued: PendingRowFacts | undefined }>>(new Map());

	const publishOne = (thing: ThingId, item: PendingRowFacts): Effect.Effect<void> =>
		Effect.tryPromise({
			try: async () => {
				let transientRef: Reference<typeof Things> | undefined;
				try {
					const state = getState(thingsState);
					let activeThings = state._tag === "Live" ? state.ref : undefined;
					if (activeThings === undefined && typeof item.ctx?.get === "function") {
						transientRef = await item.ctx.get(Things, {});
						activeThings = transientRef;
					}
					if (activeThings === undefined) return;
					await setRowFacts(activeThings, domainThing.kind, item.payload, BACKGROUND_CONTEXT);
				} finally {
					transientRef?.release();
				}
			},
			catch: (error) => {
				if (item.ctx?.abortSignal?.aborted !== true) {
					reportError(`${domainThing.plugin.name}: setRowFacts failed for ${domainThing.name} (${thing})`, error);
				}
				return undefined;
			},
		}).pipe(Effect.catch(() => Effect.void));

	const drain = (thing: ThingId, first: PendingRowFacts): Effect.Effect<void> =>
		Effect.gen(function* () {
			let current: PendingRowFacts | undefined = first;
			while (current !== undefined) {
				yield* publishOne(thing, current);
				current = modifyState(mailboxRef, (map) => {
					const entry = map.get(thing);
					if (entry === undefined || entry.queued === undefined) {
						const next = new Map(map);
						next.delete(thing);
						return [undefined, next] as const;
					}
					const next = new Map(map);
					next.set(thing, { queued: undefined });
					return [entry.queued, next] as const;
				});
			}
		});

	return (thing, record, events, ctx) => {
		let facts: DomainRowFacts | undefined;
		try {
			facts = hook({
				thing,
				version: record.version,
				state: record.state as DomainStateOf<DT>,
				views: record.views as Readonly<DomainViewsStateOf<DT>>,
				events: events as ReadonlyArray<DomainEventOf<DT>>,
			});
		} catch (error) {
			reportError(`${domainThing.plugin.name}: rowFacts hook threw for ${domainThing.name} (${thing})`, error);
			return;
		}
		if (facts === undefined) return;
		const item: PendingRowFacts = {
			payload: {
				row: thing,
				...(facts.attention !== undefined ? { attention: facts.attention } : {}),
				...(facts.touchedAt !== undefined ? { touchedAt: facts.touchedAt } : {}),
				...(facts.summary !== undefined ? { summary: facts.summary } : {}),
			},
			ctx,
		};
		const shouldStart = modifyState(mailboxRef, (map) => {
			const next = new Map(map);
			if (next.has(thing)) {
				next.set(thing, { queued: item });
				return [false, next] as const;
			}
			next.set(thing, { queued: undefined });
			return [true, next] as const;
		});
		if (shouldStart) {
			Effect.runFork(drain(thing, item));
		}
	};
}
