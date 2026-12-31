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
	// TODO
}

/** Seeds initial text state for every text declaring `initialFromInput` inside `making`. */
export async function seedDomainTextsOnMaking(
	entries: ReadonlyArray<DomainTextServerEntry>,
	decodedInput: unknown,
	thing: ThingId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	// TODO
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
	// TODO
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
	// TODO
}
