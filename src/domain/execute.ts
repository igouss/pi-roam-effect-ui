// Pure zero-`@alchemy.run/domain`-runtime domain execution kernel.
// Shared across `serveDomainThing` (sync fast-path + async OCC path),
// `makeDomainTestHarness`, and client-side optimistic view prediction.

import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type {
	DomainAggregateClass,
	DomainCommandClass,
	DomainDecideContext,
	DomainEnvelope,
	DomainTransitionStep,
	DomainViewClass,
} from "./types.ts";

/**
 * Converts a UTC epoch-millisecond timestamp into an Effect `DateTime.Utc` via
 * the safe `DateTime.make` constructor, failing explicitly on invalid values
 * (such as `NaN` or out-of-range timestamps) instead of using `DateTime.makeUnsafe`.
 */
export function utcFromMillis(epochMs: number): DateTime.Utc {
	const dt = DateTime.make(epochMs);
	if (Option.isSome(dt)) return dt.value;
	throw new RangeError(`Invalid UTC epoch milliseconds: ${String(epochMs)}`);
}

function makeDecideContext(
	aggregate: DomainAggregateClass,
	streamId: string,
	version: number,
	nowUtc: number,
): DomainDecideContext {
	return {
		id: streamId,
		commandId: `${streamId}:${String(version + 1)}`,
		stream: `${aggregate.aggregateName}/${streamId}`,
		version,
		now: utcFromMillis(nowUtc),
	};
}

/** Builds a domain event envelope with a validated `DateTime.Utc` timestamp. */
export function makeEventEnvelope(
	aggregate: DomainAggregateClass,
	streamId: string,
	seq: number,
	nowUtc: number,
): DomainEnvelope {
	return {
		id: streamId,
		stream: `${aggregate.aggregateName}/${streamId}`,
		seq,
		at: utcFromMillis(nowUtc),
		commandId: "",
		correlationId: "",
	};
}

export interface DomainStoreSnapshot {
	readonly storeVersion: number;
	readonly version: number;
	readonly state: unknown;
	readonly views: Readonly<Record<string, unknown>>;
}

export type DomainExecutionResult =
	| {
			readonly _tag: "Accepted";
			readonly version: number;
			readonly state: unknown;
			readonly views: Readonly<Record<string, unknown>>;
			readonly events: ReadonlyArray<{ readonly _tag: string }>;
			readonly reply: unknown;
	  }
	| {
			readonly _tag: "Rejected";
			readonly rejection: { readonly _tag: string };
	  };

/** Checks whether `value` is a directly returned Rejection instance (before `Effect.isEffect`!). */
export function isDirectRejection(
	value: unknown,
	cmd: DomainCommandClass,
): value is { readonly _tag: string } {
	if (typeof value !== "object" || value === null) return false;
	const tag = (value as { readonly _tag?: unknown })._tag;
	if (typeof tag !== "string") return false;
	return cmd.rejects.some((r) => value instanceof r || r.tag === tag || r._tag === tag);
}

function invokeHandler<Args extends readonly unknown[], Out = unknown>(
	fn: ((...args: never[]) => unknown) | undefined,
	...args: Args
): Out {
	return (fn as (...a: Args) => Out)(...args);
}

/** Folds domain events into one view using `ViewClass.evolve` when available. */
export function foldViewEvents(
	aggregate: DomainAggregateClass,
	view: DomainViewClass,
	initialView: unknown,
	events: ReadonlyArray<{ readonly _tag: string }>,
	streamId: string,
	baseVersion: number,
	nowUtc: number,
): unknown {
	let current = initialView;
	for (let i = 0; i < events.length; i += 1) {
		const event = events[i]!;
		const envelope = makeEventEnvelope(aggregate, streamId, baseVersion + i + 1, nowUtc);
		if (typeof view.evolve === "function") {
			current = invokeHandler(view.evolve, current, {
				name: aggregate.aggregateName,
				event,
				source: streamId,
				envelope,
				key: streamId,
			});
		} else {
			const handler = view.definition.evolve?.[event._tag];
			if (typeof handler === "function") {
				current = invokeHandler(handler, current, event, {
					envelope,
					key: streamId,
					source: aggregate,
					at: envelope.at,
				});
			}
		}
	}
	return current;
}

/** Folds events across the aggregate state and all declared views, enforcing invariants. */
function applyEventsAndInvariants(
	aggregate: DomainAggregateClass,
	views: Readonly<Record<string, DomainViewClass>>,
	snapshot: DomainStoreSnapshot,
	cmd: DomainCommandClass,
	cmdInstance: unknown,
	events: ReadonlyArray<{ readonly _tag: string }>,
	streamId: string,
	nowUtc: number,
): Extract<DomainExecutionResult, { readonly _tag: "Accepted" }> {
	const allowedTags = new Set(cmd.events.map((e) => e.tag));
	for (const ev of events) {
		if (!allowedTags.has(ev._tag)) {
			throw new Error(
				`Command "${cmd.tag}" emitted undeclared event "${ev._tag}" (declared: ${[...allowedTags].join(", ")})`,
			);
		}
	}

	let nextState = snapshot.state;
	for (let i = 0; i < events.length; i += 1) {
		const ev = events[i]!;
		const evolve = aggregate.definition.evolve[ev._tag];
		if (evolve !== undefined) {
			nextState = invokeHandler(
				evolve,
				nextState,
				ev,
				makeEventEnvelope(aggregate, streamId, snapshot.version + i + 1, nowUtc),
			);
		}
	}

	const invariants = aggregate.definition.invariants;
	if (invariants !== undefined) {
		for (const [invName, predicate] of Object.entries(invariants)) {
			if (predicate !== undefined && !invokeHandler<[unknown], boolean>(predicate, nextState)) {
				throw new Error(`Invariant "${invName}" violated after "${cmd.tag}"`);
			}
		}
	}

	const nextViews: Record<string, unknown> = {};
	for (const [viewKey, viewCls] of Object.entries(views)) {
		const currentView = snapshot.views[viewKey] ?? viewCls.definition.initial;
		nextViews[viewKey] = foldViewEvents(
			aggregate,
			viewCls,
			currentView,
			events,
			streamId,
			snapshot.version,
			nowUtc,
		);
	}

	const replyFn = aggregate.definition.reply?.[cmd.tag];
	const reply = replyFn !== undefined ? invokeHandler(replyFn, nextState, events) : undefined;

	return {
		_tag: "Accepted",
		version: snapshot.version + events.length,
		state: nextState,
		views: nextViews,
		events,
		reply,
	};
}

export type SyncDomainExecutionResult = DomainExecutionResult | { readonly _tag: "NeedsAsync" };

/**
 * Attempts purely synchronous command execution (zero fibers, runs directly
 * inside Chord's `valueHandle.update` on `Documents.line`).
 * Returns `{ _tag: "NeedsAsync" }` when `decide` or any `transition` returns an `Effect`.
 */
export function tryExecuteDomainCommandSync(
	aggregate: DomainAggregateClass,
	views: Readonly<Record<string, DomainViewClass>>,
	snapshot: DomainStoreSnapshot,
	cmd: DomainCommandClass,
	cmdInstance: unknown,
	streamId: string,
	nowUtc: number,
): SyncDomainExecutionResult {
	const decide = aggregate.definition.decide?.[cmd.tag];
	if (decide === undefined) {
		throw new Error(`Aggregate "${aggregate.aggregateName}" has no decide handler for "${cmd.tag}"`);
	}

	const decideCtx = makeDecideContext(aggregate, streamId, snapshot.version, nowUtc);
	const raw = invokeHandler(decide, snapshot.state, cmdInstance, decideCtx);
	if (isDirectRejection(raw, cmd)) {
		return { _tag: "Rejected", rejection: raw };
	}
	if (Effect.isEffect(raw)) return { _tag: "NeedsAsync" };

	const events = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
	const accepted = applyEventsAndInvariants(
		aggregate,
		views,
		snapshot,
		cmd,
		cmdInstance,
		events,
		streamId,
		nowUtc,
	);

	const transitions = aggregate.definition.transitions;
	if (transitions !== undefined) {
		const step: DomainTransitionStep = {
			before: snapshot.state,
			after: accepted.state,
			command: cmdInstance as { readonly _tag: string },
			events: accepted.events,
		};
		for (const [trName, predicate] of Object.entries(transitions)) {
			if (predicate === undefined) continue;
			const res = invokeHandler(predicate, step);
			if (Effect.isEffect(res)) return { _tag: "NeedsAsync" };
			if (res === false) {
				throw new Error(`Transition "${trName}" violated after "${cmd.tag}"`);
			}
		}
	}

	return accepted;
}

/**
 * Full Effectful command execution supporting async/service-requiring `decide`
 * and `transitions` handlers with deterministic `Clock` bound to `nowUtc`.
 */
export function executeDomainCommand<R = never>(
	aggregate: DomainAggregateClass,
	views: Readonly<Record<string, DomainViewClass>>,
	snapshot: DomainStoreSnapshot,
	cmd: DomainCommandClass,
	cmdInstance: unknown,
	streamId: string,
	nowUtc: number,
): Effect.Effect<DomainExecutionResult, Error, R> {
	return Effect.gen(function* () {
		const decide = aggregate.definition.decide?.[cmd.tag];
		if (decide === undefined) {
			return yield* Effect.fail(
				new Error(`Aggregate "${aggregate.aggregateName}" has no decide handler for "${cmd.tag}"`),
			);
		}

		const decideCtx = makeDecideContext(aggregate, streamId, snapshot.version, nowUtc);
		const raw = invokeHandler(decide, snapshot.state, cmdInstance, decideCtx);
		let events: ReadonlyArray<{ readonly _tag: string }>;

		if (isDirectRejection(raw, cmd)) {
			return { _tag: "Rejected" as const, rejection: raw };
		}

		if (Effect.isEffect(raw)) {
			const exit = yield* Effect.exit(raw as Effect.Effect<unknown, unknown, R>);
			if (exit._tag === "Failure") {
				const errOpt = Cause.findErrorOption(exit.cause);
				if (Option.isSome(errOpt) && isDirectRejection(errOpt.value, cmd)) {
					return { _tag: "Rejected" as const, rejection: errOpt.value };
				}
				return yield* Effect.failCause(exit.cause as Cause.Cause<Error>);
			}
			const out = exit.value;
			if (isDirectRejection(out, cmd)) {
				return { _tag: "Rejected" as const, rejection: out };
			}
			events = Array.isArray(out) ? out : out === undefined ? [] : [out as { readonly _tag: string }];
		} else {
			events = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw as { readonly _tag: string }];
		}

		const accepted = applyEventsAndInvariants(
			aggregate,
			views,
			snapshot,
			cmd,
			cmdInstance,
			events,
			streamId,
			nowUtc,
		);

		const transitions = aggregate.definition.transitions;
		if (transitions !== undefined) {
			const step: DomainTransitionStep = {
				before: snapshot.state,
				after: accepted.state,
				command: cmdInstance as { readonly _tag: string },
				events: accepted.events,
			};
			for (const [trName, predicate] of Object.entries(transitions)) {
				if (predicate === undefined) continue;
				const res = invokeHandler(predicate, step);
				const ok = Effect.isEffect(res)
					? yield* (res as Effect.Effect<boolean, Error, R>)
					: res;
				if (ok === false) {
					return yield* Effect.fail(new Error(`Transition "${trName}" violated after "${cmd.tag}"`));
				}
			}
		}

		return accepted;
	});
}

/**
 * Pure ~25-line optimistic view predictor for `domainThingWeb(..., { optimistic: "predict" })`.
 * Runs a pure synchronous `decide` against the current view state (when view and
 * aggregate share state shape) and folds emitted events via `View.evolve`.
 * Returns `Option.none()` when `decide` rejects, throws, or requires Effects.
 */
export function predictDomainView(
	aggregate: DomainAggregateClass,
	view: DomainViewClass,
	currentView: unknown,
	cmd: DomainCommandClass,
	cmdArgs: Record<string, unknown>,
	streamId: string,
): Option.Option<unknown> {
	const decide = aggregate.definition.decide?.[cmd.tag];
	if (decide === undefined) return Option.none();
	try {
		const cmdInstance = new cmd(cmdArgs);
		const nowUtc = Date.now();
		const decideCtx = makeDecideContext(aggregate, streamId, 0, nowUtc);
		const raw = invokeHandler(decide, currentView, cmdInstance, decideCtx);
		if (isDirectRejection(raw, cmd) || Effect.isEffect(raw)) return Option.none();
		const events = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
		return Option.some(foldViewEvents(aggregate, view, currentView, events, streamId, 0, nowUtc));
	} catch {
		return Option.none();
	}
}
