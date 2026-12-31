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
		return Effect.flatMap(PiServer, (server) => server.oneThing(Kind));
	}

	static raiseRequest<I>(
		type: RequestType<I>,
		args: Parameters<typeof raiseAsServer<I>>[2] & { readonly input: NoInfer<I> & JsonValue },
	): Effect.Effect<RaisedRequest, ChordCommandError, PiServer> {
		return Effect.flatMap(PiServer, (server) => server.raiseRequest(type, args));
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
	const things = self.get(Things, {});
	const oneThings = new Map<string, Reference<typeof OneThing>>();

	return {
		oneThing: <C extends Contract, I, F>(
			Kind: ThingKind<C, I, F>,
		): Effect.Effect<IdOf<ThingKind<C, I, F>>, ChordCommandError> =>
			Effect.gen(function* () {
				const baseCtx = yield* resolveAmbientChordCtx;
				let oneRef = oneThings.get(Kind.name);
				if (oneRef === undefined) {
					oneRef = self.get(OneThing, { kind: Kind.name });
					oneThings.set(Kind.name, oneRef);
				}
				const ref = oneRef;
				return yield* Effect.tryPromise({
					try: async (signal) => {
						const callCtx = withAbortSignal(signal, baseCtx);
						const id = await until(ref.thing, (value) => value !== "", callCtx);
						return id as IdOf<ThingKind<C, I, F>>;
					},
					catch: (error) => classifyChordError(error, { contract: Kind.name, forCommand: true }),
				});
			}),
		raiseRequest: <I>(
			type: RequestType<I>,
			args: Parameters<typeof raiseAsServer<I>>[2] & { readonly input: NoInfer<I> & JsonValue },
		): Effect.Effect<RaisedRequest, ChordCommandError> =>
			Effect.gen(function* () {
				const baseCtx = yield* resolveAmbientChordCtx;
				return yield* Effect.tryPromise({
					try: async (signal) => await raiseAsServer(things, type, args, withAbortSignal(signal, baseCtx)),
					catch: (error) => classifyChordError(error, { contract: type.name, forCommand: true }),
				});
			}),
	};
}

/** Builds a `PiServerService` acquiring short-lived holds from a `Host` or `Ctx`. */
export function makePiServerFromHost(
	hostOrCtx: Pick<Host<PiRoamPrincipal>, "get"> | Pick<Ctx<PiRoamPrincipal>, "get">,
): PiServerService {
	return {
		oneThing: <C extends Contract, I, F>(
			Kind: ThingKind<C, I, F>,
		): Effect.Effect<IdOf<ThingKind<C, I, F>>, ChordCommandError> =>
			Effect.gen(function* () {
				const baseCtx = yield* resolveAmbientChordCtx;
				return yield* Effect.tryPromise({
					try: async (signal) => {
						const callCtx = withAbortSignal(signal, baseCtx);
						const oneRef = await hostOrCtx.get(OneThing, { kind: Kind.name }, callCtx);
						try {
							const id = await until(oneRef.thing, (value) => value !== "", callCtx);
							return id as IdOf<ThingKind<C, I, F>>;
						} finally {
							if (
								"release" in oneRef &&
								typeof (oneRef as { readonly release?: unknown }).release === "function"
							) {
								(oneRef as { readonly release: () => void }).release();
							}
						}
					},
					catch: (error) => classifyChordError(error, { contract: Kind.name, forCommand: true }),
				});
			}),
		raiseRequest: <I>(
			type: RequestType<I>,
			args: Parameters<typeof raiseAsServer<I>>[2] & { readonly input: NoInfer<I> & JsonValue },
		): Effect.Effect<RaisedRequest, ChordCommandError> =>
			Effect.gen(function* () {
				const baseCtx = yield* resolveAmbientChordCtx;
				return yield* Effect.tryPromise({
					try: async (signal) => {
						const callCtx = withAbortSignal(signal, baseCtx);
						const things = await hostOrCtx.get(Things, {}, callCtx);
						try {
							return await raiseAsServer(things, type, args, callCtx);
						} finally {
							if (
								"release" in things &&
								typeof (things as { readonly release?: unknown }).release === "function"
							) {
								(things as { readonly release: () => void }).release();
							}
						}
					},
					catch: (error) => classifyChordError(error, { contract: type.name, forCommand: true }),
				});
			}),
	};
}

/** Provides an already-constructed `PiServerService`. */
export const PiServerLayer = (service: PiServerService): Layer.Layer<PiServer> => Layer.succeed(PiServer, service);

/** Provides `PiServer` backed by a local object's `self.get(...)`. */
export const PiServerFromSelfLayer = (self: Pick<Self<PiRoamPrincipal>, "get">): Layer.Layer<PiServer> =>
	Layer.sync(PiServer, () => makePiServerFromSelf(self));

/** Provides `PiServer` reading `ChordSelf` from the layer context. */
export const PiServerLive: Layer.Layer<PiServer, never, ChordSelf> = Layer.effect(
	PiServer,
	Effect.map(ChordSelf, (self) => makePiServerFromSelf(self)),
);

/** Provides `PiServer` backed by a Chord `Host` or call `Ctx`. */
export const PiServerFromHostLayer = (
	hostOrCtx: Pick<Host<PiRoamPrincipal>, "get"> | Pick<Ctx<PiRoamPrincipal>, "get">,
): Layer.Layer<PiServer> => Layer.sync(PiServer, () => makePiServerFromHost(hostOrCtx));

/**
 * Provides `PiServer` via a host-lifetime `contribute(...)` object holding
 * `Things` and `OneThing` references cleanly across server restarts.
 */
export const PiServerFromFacetHostLayer = (
	host: FacetHost<PiRoamPrincipal>,
	contributorId: Parameters<typeof contribute>[1],
): Layer.Layer<PiServer> => {
	const currentRef = makeState<PiServerService | undefined>(undefined);
	contribute(host, contributorId, (self) => {
		const svc = makePiServerFromSelf(self);
		setState(currentRef, svc);
		self.open(
			async () => svc,
			async (opened) => {
				modifyState(currentRef, (prev): readonly [undefined, PiServerService | undefined] =>
					prev === opened ? [undefined, undefined] : [undefined, prev],
				);
			},
		);
	});
	return Layer.sync(PiServer, () => {
		const active = getState(currentRef);
		if (active === undefined) {
			throw new Error(`PiServer contributor "${String(contributorId)}" is not live.`);
		}
		return active;
	});
};

/** Resolves a seeded singleton Thing's live `ThingId` from the ambient `PiServer` service. */
export function getOneThingEffect<C extends Contract, I, F>(
	Kind: ThingKind<C, I, F>,
): Effect.Effect<IdOf<ThingKind<C, I, F>>, ChordCommandError, PiServer> {
	return Effect.flatMap(PiServer, (server) => server.oneThing(Kind));
}

/** Raises a registered Pi Roam Request from trusted server code via the ambient `PiServer` service. */
export function raiseServerRequestEffect<I>(
	type: RequestType<I>,
	args: Parameters<typeof raiseAsServer<I>>[2] & { readonly input: NoInfer<I> & JsonValue },
): Effect.Effect<RaisedRequest, ChordCommandError, PiServer> {
	return Effect.flatMap(PiServer, (server) => server.raiseRequest(type, args));
}
