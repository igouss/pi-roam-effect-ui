// Compile-time + runtime type-alignment regression suite.
// Every `@ts-expect-error` below is checked by `tsc -p .`: if any type weakening
// or `any`/`unknown` erasure returns, TypeScript fails with TS2578 (unused directive).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	type Context,
	type FacetHost,
	type FacetSelf,
	type IdOf,
	int,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	plugin,
	Server,
	str,
	type ThingKind,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { BoltIcon, type ThingViewProps } from "@earendil-works/pi-roam/v1/web";
import type { SessionObjects } from "@earendil-works/pi-roam/v1/worker/harness";
import * as ContextTag from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import type { ComponentType } from "react";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { SmokeDocScreen, SmokeDocSettings, SmokeDocStatus, smokeWeb } from "../examples/smoke-consumer/web.ts";
import {
	type ChordFailedError,
	type ChordUnavailableError,
	callHold,
	makeChordCommand,
	makeChordQuery,
	matchChordQuery,
	type MethodArgsOf,
	type MethodResultOf,
	runChordEffect,
	watchHold,
} from "../src/chord/index.ts";
import {
	Aggregate,
	type AnyAggregate,
	type AnyCommand,
	type AnyView,
	Command,
	defineDomainThing,
	type DomainAggregateClass,
	type DomainCommandClass,
	type DomainViewClass,
	Event,
	Rejection,
	View,
} from "../src/domain/index.ts";
import { serveDomainThing } from "../src/domain/server.ts";
import { domainThingWeb } from "../src/domain/web.ts";
import { domainThingTools } from "../src/domain/worker.ts";
import { PiJsonValueSchema, PiThingIdSchema, PiWorkspaceIdSchema, toPiSchema } from "../src/schema.ts";
import { effectJob } from "../src/server/index.ts";
import { makeDomainTestHarness } from "../src/testing/index.ts";
import {
	type ComponentPropsOf,
	type ComponentRequirementsOf,
	effectView,
	type PortalRegistry,
	reactPortal,
} from "../src/web/index.ts";
import { callWorkerThingMethod, defineEffectTool, registerEffectHarness } from "../src/worker/index.ts";

// ---------------------------------------------------------------------------
// 1. Type-level utility helpers
// ---------------------------------------------------------------------------

type AssertTrue<T extends true> = T;
type IsAny<T> = 0 extends 1 & T ? true : false;
type IsUnknown<T> = IsAny<T> extends true ? false : unknown extends T ? true : false;

// ---------------------------------------------------------------------------
// 2. `@alchemy.run/domain` structural + runtime alignment (transitions,
//    DecideContext, Envelope with DateTime.Utc, and commands without `reply`)
// ---------------------------------------------------------------------------

const _assertDomainStructuralAlignment = (
	agg: AnyAggregate,
	cmd: AnyCommand,
	view: AnyView,
) => {
	const _a: DomainAggregateClass = agg;
	const _c: DomainCommandClass = cmd;
	const _v: DomainViewClass = view;
	return [_a, _c, _v];
};
void _assertDomainStructuralAlignment;

const alignPlugin = plugin("igouss.type-align-test");
const alignMsg = (key: string) => ({ namespace: "igouss.type-align-test", key, params: [] });

const CounterId = Schema.String.pipe(Schema.brand("AlignCounterId"));

class CounterIncremented extends Event("CounterIncremented", {
	delta: Schema.Int,
	atEpochMs: Schema.Number,
	seenVersion: Schema.Int,
}) {}

class NegativeDelta extends Rejection("NegativeDelta", { delta: Schema.Int }) {}

// Intentionally omits `reply` to verify commands without `reply` satisfy `DomainCommandClass`!
class IncrementCounter extends Command("IncrementCounter", {
	input: { counterId: CounterId, delta: Schema.Int },
	events: [CounterIncremented],
	rejects: [NegativeDelta],
}) {}

const CounterState = Schema.Struct({
	total: Schema.Int,
	lastSeq: Schema.Int,
	lastAtEpochMs: Schema.Number,
});

class CounterAggregate extends Aggregate("AlignCounter", {
	id: CounterId,
	state: CounterState,
	initial: { total: 0, lastSeq: 0, lastAtEpochMs: 0 },
	commands: [IncrementCounter],
	keyOf: (cmd) => cmd.counterId,
	transitions: {
		MonotonicAndBounded: (step) =>
			step.after.total >= step.before.total &&
			step.after.total - step.before.total <= 10 &&
			step.command._tag === "IncrementCounter" &&
			step.events.length === 1,
	},
	decide: {
		IncrementCounter: (_state, cmd, ctx) => {
			if (cmd.delta < 0) return new NegativeDelta({ delta: cmd.delta });
			return [
				new CounterIncremented({
					delta: cmd.delta,
					atEpochMs: DateTime.toEpochMillis(ctx.now),
					seenVersion: ctx.version,
				}),
			];
		},
	},
	evolve: {
		CounterIncremented: (state, ev, envelope) => ({
			total: state.total + ev.delta,
			lastSeq: envelope.seq,
			lastAtEpochMs: DateTime.toEpochMillis(envelope.at),
		}),
	},
}) {}

class CounterOverview extends View("AlignCounterOverview", {
	from: [CounterAggregate],
	key: CounterAggregate,
	state: CounterState,
	initial: { total: 0, lastSeq: 0, lastAtEpochMs: 0 },
	evolve: {
		CounterIncremented: (view, ev, ctx) => ({
			total: view.total + ev.delta,
			lastSeq: ctx.envelope.seq,
			lastAtEpochMs: DateTime.toEpochMillis(ctx.envelope.at),
		}),
	},
}) {}

const CounterPingEvent = Schema.Struct({ total: Schema.Int });

const AlignCounterThing = defineDomainThing(alignPlugin, {
	name: "align-counter",
	aggregate: CounterAggregate,
	idField: "counterId",
	views: { overview: CounterOverview },
	events: { ping: CounterPingEvent },
	input: Schema.Struct({ start: Schema.optional(Schema.Int) }),
	ticks: {
		read: { label: alignMsg("read"), atLeast: viewer },
		edit: { label: alignMsg("edit"), atLeast: viewer },
	},
});

const alignWeb = domainThingWeb(AlignCounterThing);

// ---------------------------------------------------------------------------
// 3. Compile-time negative & positive assertions (checked by `tsc -p .`)
// ---------------------------------------------------------------------------

class RequiredTestService extends ContextTag.Service<RequiredTestService, { readonly n: number }>()(
	"igouss.type-align-test/RequiredTestService",
) {}

class UnprovidedDepService extends ContextTag.Service<UnprovidedDepService, { readonly s: string }>()(
	"igouss.type-align-test/UnprovidedDepService",
) {}

const RpcContract = alignPlugin.remote("rpc-probe", {
	version: 1,
	hostAddress: () => Server(),
	params: { id: str() },
	state: { count: int() },
	methods: {
		ping: method(nul(), str()),
		add: method(obj({ delta: int() }), int()),
	},
});

// Purely type-checked block (never executed at runtime).
function _compileTimeTypeAssertions(host: FacetHost<PiRoamPrincipal>, self: FacetSelf, objects: SessionObjects) {
	// 3a. `defineDomainThing` preserves pure `ThingKind` assignability AND distinct `IdOf` brands.
	const _asThingKind: ThingKind = AlignCounterThing;
	void _asThingKind;
	const takeSmokeId = (_id: IdOf<typeof SmokeDoc>) => {};
	const alignId = "t-1" as IdOf<typeof AlignCounterThing>;
	// @ts-expect-error IdOf<AlignCounterThing> is NOT assignable to IdOf<SmokeDoc>
	takeSmokeId(alignId);

	// 3b. `reactPortal` preserves `PortalRegistry` in `R` and NEVER widens `R` to `any`!
	const Bolt = reactPortal(BoltIcon);
	const PortalComp = Html.component({
		name: "PortalProbe",
		model: Schema.Struct({}),
		message: Schema.Never,
	}).make({
		init: () => ({}),
		update: () => ({}),
		view: (h) => h.div.children(Bolt(h, { size: 16 })),
	});
	type PortalR = ComponentRequirementsOf<typeof PortalComp>;
	const _portalNotAny: AssertTrue<IsAny<PortalR> extends false ? true : false> = true;
	const _portalHasRegistry: AssertTrue<[PortalRegistry] extends [PortalR] ? true : false> = true;
	void [_portalNotAny, _portalHasRegistry];

	// 3c. `ComponentPropsOf` extracts exact props even on `message: Schema.Never` components.
	type StatusProps = ComponentPropsOf<typeof SmokeDocStatus>;
	const _statusNotRecord: AssertTrue<IsAny<StatusProps> extends false ? true : false> = true;
	void _statusNotRecord;
	// @ts-expect-error StatusProps requires workspace & thing, rejects bogus keys
	const _badStatusProps: StatusProps = { totallyWrong: 123 };
	void _badStatusProps;

	// 3d. `makeChordQuery` & `makeChordCommand` produce nominal service tags (NOT unknown / any).
	const ProbeQ = makeChordQuery("align/probe-q", {
		contract: RpcContract,
		args: { id: Schema.String },
		params: ({ id }) => ({ id }),
		read: ["count"] as const,
	});
	const ProbeAdd = makeChordCommand("align/probe-add", {
		contract: RpcContract,
		method: "add",
		args: { id: Schema.String, delta: Schema.Int },
		params: ({ id }) => ({ id }),
		payload: ({ delta }) => ({ delta }),
		success: Schema.Int,
	});
	const ProbePing = makeChordCommand("align/probe-ping", {
		contract: RpcContract,
		method: "ping",
		args: { id: Schema.String },
		params: ({ id }) => ({ id }),
		success: Schema.String,
	});
	type QOut = Layer.Success<typeof ProbeQ.live>;
	type COut = Layer.Success<typeof ProbeAdd.live>;
	const _qNotUnknown: AssertTrue<IsUnknown<QOut> extends false ? true : false> = true;
	const _cNotUnknown: AssertTrue<IsUnknown<COut> extends false ? true : false> = true;
	const _qNotAny: AssertTrue<IsAny<QOut> extends false ? true : false> = true;
	const _cNotAny: AssertTrue<IsAny<COut> extends false ? true : false> = true;
	void [_qNotUnknown, _cNotUnknown, _qNotAny, _cNotAny, ProbePing];

	// `makeChordCommand` rejects wrong payload shape and mismatched success schema.
	makeChordCommand("align/bad-payload", {
		contract: RpcContract,
		method: "add",
		args: { id: Schema.String },
		params: ({ id }) => ({ id }),
		// @ts-expect-error `add` expects `{ delta: number }`, not `{ wrong: string }`
		payload: () => ({ wrong: "nope" }),
		success: Schema.Int,
	});
	makeChordCommand("align/bad-success", {
		contract: RpcContract,
		method: "add",
		args: { id: Schema.String, delta: Schema.Int },
		params: ({ id }) => ({ id }),
		payload: ({ delta }) => ({ delta }),
		// @ts-expect-error `add` returns `number`, not `string`
		success: Schema.String,
	});

	// 3e. `callHold` enforces method args, return type, and nullary `nul()` methods.
	const _pingArgs: AssertTrue<[MethodArgsOf<typeof RpcContract, "ping">] extends [undefined] ? true : false> = true;
	const _pingRes: AssertTrue<[MethodResultOf<typeof RpcContract, "ping">] extends [string] ? true : false> = true;
	void [_pingArgs, _pingRes];
	void callHold(RpcContract, { id: "1" }, "ping");
	void callHold(RpcContract, { id: "1" }, "add", { delta: 3 });
	// @ts-expect-error nullary `ping` rejects a payload argument
	void callHold(RpcContract, { id: "1" }, "ping", { extra: 1 });
	// @ts-expect-error unary `add` requires its payload argument
	void callHold(RpcContract, { id: "1" }, "add");
	// @ts-expect-error unary `add` rejects wrong payload shape
	void callHold(RpcContract, { id: "1" }, "add", { wrong: true });
	// @ts-expect-error unknown method name rejected
	void callHold(RpcContract, { id: "1" }, "doesNotExist", {});

	// 3f. `domainThingWeb` produces nominal `layer` (no `any`) and `effectView` enforces it!
	type SmokeLayerOut = Layer.Success<typeof smokeWeb.layer>;
	const _smokeLayerNotAny: AssertTrue<IsAny<SmokeLayerOut> extends false ? true : false> = true;
	const _smokeLayerNotUnknown: AssertTrue<IsUnknown<SmokeLayerOut> extends false ? true : false> = true;
	void [_smokeLayerNotAny, _smokeLayerNotUnknown];

	// Valid: matching layer satisfies SmokeDocScreen / SmokeDocSettings / SmokeDocStatus
	const _okScreen = effectView(SmokeDocScreen, { layer: smokeWeb.layer });
	const _okSettings = effectView(SmokeDocSettings, { layer: smokeWeb.layer });
	const _okStatus = effectView(SmokeDocStatus, { layer: smokeWeb.layer });
	const _okPortalNoLayer = effectView(PortalComp);
	void [_okScreen, _okSettings, _okStatus, _okPortalNoLayer];

	// @ts-expect-error omitting `layer` for a component with query/command requirements is a compile error
	effectView(SmokeDocScreen);
	// @ts-expect-error passing a DIFFERENT DomainThing's layer fails compile-time requirement check!
	effectView(SmokeDocScreen, { layer: alignWeb.layer });
	const brokenLayer: Layer.Layer<SmokeLayerOut, never, UnprovidedDepService> = null as never;
	effectView(SmokeDocScreen, {
		// @ts-expect-error UnprovidedDepService is not in IslandProvidedServices
		layer: brokenLayer,
	});
	const failingLayer: Layer.Layer<SmokeLayerOut, Error, never> = null as never;
	effectView(SmokeDocScreen, {
		// @ts-expect-error Layer error channel must be `never`
		layer: failingLayer,
	});

	// `effectView` preserves prop compatibility against Pi Roam `ThingViewProps`!
	const ExtraPropComp = Html.component({
		name: "ExtraPropComp",
		props: Schema.Struct({
			workspace: PiWorkspaceIdSchema,
			thing: PiThingIdSchema,
			extraRequired: Schema.Number,
		}),
		model: Schema.Struct({}),
		message: Schema.Never,
	}).make({
		init: () => ({}),
		update: () => ({}),
		view: (h) => h.span(String(h.props.extraRequired)),
	});
	const ExtraPropView = effectView(ExtraPropComp);
	// @ts-expect-error ThingViewProps does not provide `extraRequired`
	const _badViewSlot: ComponentType<ThingViewProps<typeof SmokeDoc>> = ExtraPropView;
	void _badViewSlot;

	// 3g. `runChordEffect`, `effectJob`, `defineEffectTool`, `serveDomainThing` require runtime/layer when R != never!
	const needsService = Effect.gen(function* () {
		const svc = yield* RequiredTestService;
		return svc.n;
	});
	const ctx: Context = BACKGROUND_CONTEXT;
	// @ts-expect-error missing ManagedRuntime when Effect requires RequiredTestService
	void runChordEffect(ctx, needsService);
	// @ts-expect-error missing EffectRuntimeHandle when job requires RequiredTestService
	effectJob({ run: () => needsService });
	defineEffectTool({
		name: "needs-svc",
		description: "test",
		input: Schema.Struct({}),
		output: Schema.Number,
		// @ts-expect-error missing ManagedRuntime when tool requires RequiredTestService
		run: () => needsService,
	});
	// @ts-expect-error missing `layer` when onCommittedEvents requires RequiredTestService
	serveDomainThing(host, self, AlignCounterThing, {
		onCommittedEvents: () => needsService.pipe(Effect.asVoid),
	});

	// 3h. `serveDomainThing` provides exact typed views, events, and emit!
	serveDomainThing(host, self, AlignCounterThing, {
		rowFacts: ({ views }) => {
			const total: number = views.overview.total;
			return { summary: { total } };
		},
		onCommittedEvents: ({ events, emit }) => {
			for (const ev of events) {
				const _delta: number = ev.delta;
				emit("ping", { total: _delta });
				// @ts-expect-error undeclared event channel rejected
				emit("unknownChannel", { total: _delta });
				// @ts-expect-error wrong event payload shape rejected
				emit("ping", { wrong: "nope" });
			}
		},
	});

	// 3i. `watchHold`, `callWorkerThingMethod`, `registerEffectHarness`, `domainThingTools` preserve exact contract types.
	// @ts-expect-error invalid state member rejected on DomainThing contract
	void watchHold(AlignCounterThing.contract, { workspace: "w" as never, thing: alignId }, { read: ["nonexistent"] });
	// @ts-expect-error invalid method name rejected on DomainThing contract
	void callWorkerThingMethod(AlignCounterThing, objects, {}, "nonexistent", {});
	registerEffectHarness(self, AlignCounterThing, (things) => {
		const _firstRef = things[0]?.ref;
		const _overview = _firstRef?.overview;
		void _overview;
		return { part: { tools: [] } };
	});
	domainThingTools(self, AlignCounterThing, {
		include: ["get-overview", "increment-counter"],
	});
	domainThingTools(self, AlignCounterThing, {
		// @ts-expect-error unknown tool verb rejected
		include: ["not-a-real-verb"],
	});

	// 3j. `matchChordQuery` excludes `ChordUnavailableError` from `failed` and includes `ChordFailedError`.
	const res: AsyncResult.AsyncResult<number, ChordUnavailableError | ChordFailedError> = AsyncResult.initial();
	matchChordQuery(res, {
		loading: () => 0,
		unavailable: (u) => {
			const _tag: "ChordUnavailableError" = u._tag;
			return _tag.length;
		},
		failed: (f) => {
			const _tag: "ChordFailedError" = f._tag;
			return _tag.length;
		},
		ready: (v) => v,
	});
}
void _compileTimeTypeAssertions;

// ---------------------------------------------------------------------------
// 4. Runtime verification of `@alchemy.run/domain` execution alignment & PiJsonValueSchema
// ---------------------------------------------------------------------------

describe("Type alignment & runtime contract conformance", () => {
	it("passes real DecideContext, Envelope (DateTime.Utc), and Transition objects, and handles no-reply commands", async () => {
		const fixedNow = 1_750_000_000_000;
		const h = makeDomainTestHarness(AlignCounterThing, { nowUtc: fixedNow });

		const accepted = await h.dispatch("IncrementCounter", { delta: 4 });
		assert.equal(accepted._tag, "Accepted");
		assert.equal(accepted.state.total, 4);
		assert.equal(accepted.state.lastSeq, 1);
		assert.equal(accepted.state.lastAtEpochMs, fixedNow);
		assert.deepEqual(h.view("overview"), {
			total: 4,
			lastSeq: 1,
			lastAtEpochMs: fixedNow,
		});
		assert.equal(h.events[0]?.seenVersion, 0);
		assert.equal(h.events[0]?.atEpochMs, fixedNow);

		// Typed rejection on negative delta
		const rejected = await h.dispatch("IncrementCounter", { delta: -2 });
		assert.equal(rejected._tag, "Rejected");
		assert.equal(rejected.rejection._tag, "NegativeDelta");
		assert.equal(rejected.rejection.delta, -2);

		// Transition guard receives `{ before, after, command, events }` and rejects delta > 10!
		await assert.rejects(
			() => h.dispatch("IncrementCounter", { delta: 25 }),
			/Transition "MonotonicAndBounded" violated/,
		);
	});

	it("validates JSON values at runtime in PiJsonValueSchema while compiling to Chord `{}`", () => {
		const decode = Schema.decodeUnknownSync(PiJsonValueSchema);
		assert.deepEqual(decode({ a: [1, true, "ok", null] }), { a: [1, true, "ok", null] });
		assert.deepEqual(toPiSchema(PiJsonValueSchema), {});

		for (const bad of [undefined, Number.NaN, Number.POSITIVE_INFINITY, () => {}, Symbol("x"), new Date()]) {
			assert.throws(() => decode(bad), `Expected PiJsonValueSchema to reject ${String(bad)}`);
		}
	});
});
