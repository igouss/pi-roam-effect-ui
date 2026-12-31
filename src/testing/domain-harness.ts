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
 * Creates a zero-mock in-memory backend for a `DomainThing` wired directly to
 * `PiChord`, executing real `@alchemy.run/domain` `decide`, `invariants`,
 * `evolve`, `View.evolve`, and collaborative `texts` semantics.
 */
export function makeDomainTestHarness<DT extends AnyDomainThing>(
	domainThing: DT,
	options?: DomainTestHarnessOptions<DT>,
): DomainTestHarness<DT> {
	// TODO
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
	// TODO
}
