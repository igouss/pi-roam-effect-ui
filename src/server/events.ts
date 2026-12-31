// Server-side typed `DomainEvents` ambient Effect service and explicit
// `StateRef`-backed `ManagedRuntime` host contributor for `serveDomainThing`.

import {
	type ComposeContext,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type RegistryTable,
} from "@earendil-works/pi-roam/v1";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { AnyDomainThing, DomainEventMemberOf, DomainEventPayloadOf } from "../domain/types.ts";
import { getState, makeState, modifyState, setState } from "../state.ts";

/** Typed emitter over a `DomainThing`'s declared Chord `events` members. */
export interface DomainEventEmitter<DT extends AnyDomainThing = AnyDomainThing> {
	readonly emit: <K extends DomainEventMemberOf<DT>>(eventMember: K, payload: DomainEventPayloadOf<DT, K>) => void;
	readonly emitEffect: <K extends DomainEventMemberOf<DT>>(
		eventMember: K,
		payload: DomainEventPayloadOf<DT, K>,
	) => Effect.Effect<void>;
}

/**
 * Ambient Effect service allowing effectful `decide` handlers and Effect-returning
 * `onCommittedEvents` hooks to emit typed Chord `events` on the active Thing.
 */
export class DomainEvents extends Context.Service<DomainEvents, DomainEventEmitter<AnyDomainThing>>()(
	"igouss.effect-ui/DomainEvents",
) {
	/** Narrows `DomainEvents` to the declared Chord `events` of `domainThing`. */
	static typed<DT extends AnyDomainThing>(_thing?: DT): Effect.Effect<DomainEventEmitter<DT>, never, DomainEvents> {
		// TODO
	}

	/** Emits a typed Chord event declared on `thing` via ambient `DomainEvents`. */
	static emit<DT extends AnyDomainThing, K extends DomainEventMemberOf<DT>>(
		_thing: DT,
		eventMember: K,
		payload: DomainEventPayloadOf<DT, K>,
	): Effect.Effect<void, never, DomainEvents> {
		// TODO
	}

	/** Emits a Chord event by member name via ambient `DomainEvents`. */
	static emitUntyped(eventMember: string, payload: unknown): Effect.Effect<void, never, DomainEvents> {
		// TODO
	}
}

export type RuntimeSlotState<R> =
	| { readonly _tag: "Unopened" }
	| { readonly _tag: "Live"; readonly runtime: ManagedRuntime.ManagedRuntime<R, never> };

export interface ServedDomainRuntime<R> {
	readonly getLive: () => ManagedRuntime.ManagedRuntime<R, never> | undefined;
	readonly getFromSelf: (thingSelf: unknown) => ManagedRuntime.ManagedRuntime<R, never> | undefined;
}

/**
 * Hosts an optional `ManagedRuntime<R, never>` in a single `contribute(...)`
 * object backed by an explicit tagged `StateRef` (`Unopened | Live`).
 */
export function serveDomainRuntime<R>(
	host: FacetHost<PiRoamPrincipal>,
	domainThing: AnyDomainThing,
	layer: Layer.Layer<R, never, never> | undefined,
): ServedDomainRuntime<R> {
	// TODO
}
