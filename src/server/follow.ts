// Server-side `PiServer` Effect service & Layer bridges for `OneThing` and `raiseAsServer`.
// Re-exports facet-neutral `ChordSelf`, `CurrentChordCtx`, `streamToFollowAttach`,
// `atomToFollowAttach`, `makeAtomFollowAttach`, and `runChordTx`.

import {
	type Contract,
	type Ctx,
	contribute,
	type FacetHost,
	type Host,
	type IdOf,
	type JsonValue,
	type PiRoamPrincipal,
	type RaisedRequest,
	type Reference,
	type RequestType,
	type Self,
	type ThingKind,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { OneThing, raiseAsServer, Things } from "@earendil-works/pi-roam/v1/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { ChordSelf, type CurrentChordCtx, resolveAmbientChordCtx } from "../chord/follow-attach.ts";
import { type ChordCommandError, classifyChordError } from "../errors.ts";
import { getState, makeState, modifyState, setState } from "../state.ts";
import type { DomainEvents } from "./events.ts";

export {
	atomToFollowAttach,
	ChordSelf,
	ChordSelfLayer,
	CurrentChordCtx,
	CurrentChordCtxLayer,
	makeAtomFollowAttach,
	resolveAmbientChordCtx,
	runChordTx,
	runEffectWithAbortSignal,
	streamToFollowAttach,
} from "../chord/follow-attach.ts";

export interface PiServerService {
	readonly oneThing: <C extends Contract, I, F>(
		Kind: ThingKind<C, I, F>,
	) => Effect.Effect<IdOf<ThingKind<C, I, F>>, ChordCommandError>;
	readonly raiseRequest: <I>(
		type: RequestType<I>,
		args: Parameters<typeof raiseAsServer<I>>[2] & { readonly input: NoInfer<I> & JsonValue },
	) => Effect.Effect<RaisedRequest, ChordCommandError>;
}

/** Ambient Effect service exposing trusted server operations (`OneThing`, `raiseAsServer`). */
export class PiServer extends Context.Service<PiServer, PiServerService>()("igouss.effect-ui/PiServer") {
	static oneThing<C extends Contract, I, F>(
		Kind: ThingKind<C, I, F>,
	): Effect.Effect<IdOf<ThingKind<C, I, F>>, ChordCommandError, PiServer> {
		// TODO
	}

	static raiseRequest<I>(
		type: RequestType<I>,
		args: Parameters<typeof raiseAsServer<I>>[2] & { readonly input: NoInfer<I> & JsonValue },
	): Effect.Effect<RaisedRequest, ChordCommandError, PiServer> {
		// TODO
	}
}

/**
 * `@alchemy.run/domain` command middleware declaring that `decide` and
 * `transitions` may read `PiServer`, `ChordSelf`, `CurrentChordCtx`, and `DomainEvents` without casts.
 */
export class PiServerMiddleware extends RpcMiddleware.Service<
	PiServerMiddleware,
	{ provides: PiServer | ChordSelf | CurrentChordCtx | DomainEvents }
>()("igouss.effect-ui/PiServerMiddleware") {}

/** Builds a `PiServerService` backed by a local object's `self.get(...)` holds (cached per attempt). */
export function makePiServerFromSelf(self: Pick<Self<PiRoamPrincipal>, "get">): PiServerService {
	// TODO
}

/** Builds a `PiServerService` acquiring short-lived holds from a `Host` or `Ctx`. */
export function makePiServerFromHost(
	hostOrCtx: Pick<Host<PiRoamPrincipal>, "get"> | Pick<Ctx<PiRoamPrincipal>, "get">,
): PiServerService {
	// TODO
}

/** Provides an already-constructed `PiServerService`. */
export const PiServerLayer = (service: PiServerService): Layer.Layer<PiServer> => {
	// TODO
};

/** Provides `PiServer` backed by a local object's `self.get(...)`. */
export const PiServerFromSelfLayer = (self: Pick<Self<PiRoamPrincipal>, "get">): Layer.Layer<PiServer> =>
	{
	// TODO
};

/** Provides `PiServer` reading `ChordSelf` from the layer context. */
export const PiServerLive: Layer.Layer<PiServer, never, ChordSelf> = Layer.effect(
	PiServer,
	Effect.map(ChordSelf, (self) => makePiServerFromSelf(self)),
);

/** Provides `PiServer` backed by a Chord `Host` or call `Ctx`. */
export const PiServerFromHostLayer = (
	hostOrCtx: Pick<Host<PiRoamPrincipal>, "get"> | Pick<Ctx<PiRoamPrincipal>, "get">,
): Layer.Layer<PiServer> => {
	// TODO
};

/**
 * Provides `PiServer` via a host-lifetime `contribute(...)` object holding
 * `Things` and `OneThing` references cleanly across server restarts.
 */
export const PiServerFromFacetHostLayer = (
	host: FacetHost<PiRoamPrincipal>,
	contributorId: Parameters<typeof contribute>[1],
): Layer.Layer<PiServer> => {
	// TODO
};

/** Resolves a seeded singleton Thing's live `ThingId` from the ambient `PiServer` service. */
export function getOneThingEffect<C extends Contract, I, F>(
	Kind: ThingKind<C, I, F>,
): Effect.Effect<IdOf<ThingKind<C, I, F>>, ChordCommandError, PiServer> {
	// TODO
}

/** Raises a registered Pi Roam Request from trusted server code via the ambient `PiServer` service. */
export function raiseServerRequestEffect<I>(
	type: RequestType<I>,
	args: Parameters<typeof raiseAsServer<I>>[2] & { readonly input: NoInfer<I> & JsonValue },
): Effect.Effect<RaisedRequest, ChordCommandError, PiServer> {
	// TODO
}
