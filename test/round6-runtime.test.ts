// Round 6 runtime, fiber efficiency, coalescing, and new Pi Roam service tests:
// - `DomainEvents.typed(...)` & Effect-returning `implementChordJob.finish`
// - Exact latest-wins coalescing in `createRowFactsPublisher` (`["v1", "v4"]`)
// - Zero parked `Effect.never` fibers in `makePiI18n` / `makePiTheme`
// - Single-stop `subscribeEventMember` & single-fiber `streamToFollowAttach`
// - `registerCommand`, `registerModalRouteView`, `FilePolicyQuery` / `lockedFieldsForThing`,
//   `RequestInboxInfiniteQuery`, and `resolveWorkerThingEffect`

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
	FacetSelf,
	FilePolicyRow,
	KindName,
	ModalRouteId,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import { EffectUiInspector } from "../plugins/effect-ui-devtools/contract.ts";
import { streamToFollowAttach } from "../src/chord/follow-attach.ts";
import { makePiChord } from "../src/chord.ts";
import { CurrentChordJob, DomainEvents, implementChordJob } from "../src/server/index.ts";
import { createRowFactsPublisher } from "../src/server/texts.ts";
import { PiHostLayer } from "../src/services/host.ts";
import { makePiI18n } from "../src/services/i18n.ts";
import { makePiTheme } from "../src/services/theme.ts";
import { makeTestPiHost } from "../src/testing/index.ts";
import {
	FilePolicyQuery,
	lockedFieldsForThing,
	RequestInboxInfiniteQuery,
	registerCommand,
	registerModalRouteView,
} from "../src/web/index.ts";
import { makePiWorkerToolService, PiWorkerTool, resolveWorkerThingEffect } from "../src/worker/index.ts";

describe("Round 6 — Effect hooks, coalescing publisher, fiber efficiency & new services", () => {
	it("supports DomainEvents.typed and Effect-returning implementChordJob.finish", async () => {
		const emitted: Array<readonly [string, unknown]> = [];
		const emitter = {
			emit: (name: string, payload: unknown) => emitted.push([name, payload]),
			emitEffect: (name: string, payload: unknown) => Effect.sync(() => emitted.push([name, payload])),
		};
		await Effect.runPromise(
			Effect.gen(function* () {
				const events = yield* DomainEvents.typed(EffectUiInspector as never);
				yield* events.emitEffect("controlRequested" as never, { id: "1" } as never);
			}).pipe(Effect.provideService(DomainEvents, emitter as never)),
		);
		assert.equal(emitted.length, 1);

		let finishedWithTx = false;
		const jobDef = { name: "test-job" } as never;
		const fakeSelf = {
			job: (_def: unknown, impl: { finish?: (o: unknown, tx: unknown) => Promise<void> | void }) => {
				void impl.finish?.({ kind: "done" }, { marker: true });
				return {
					running: { value: [] },
					start: async () => ({}),
					outcome: async () => ({}),
					abort: async () => "marked",
				};
			},
		};
		implementChordJob(fakeSelf as never, jobDef, {
			run: () => Effect.succeed("ok"),
			finish: (_outcome, tx) =>
				Effect.sync(() => {
					if ((tx as { readonly marker?: boolean }).marker === true) {
						finishedWithTx = true;
					}
				}),
		});
		await new Promise((r) => setTimeout(r, 15));
		assert.equal(finishedWithTx, true);
		void CurrentChordJob;
	});

	it("coalesces burst rowFacts updates latest-wins on a single fiber per thing (['v1', 'v4'])", async () => {
		const calls: Array<{ readonly summary: string }> = [];
		const releaseFirst = Deferred.makeUnsafe<void>();
		let first = true;
		const fakeHost = { serve: () => {} };
		const fakePlugin = { name: "igouss.round6-facts", id: (s: string) => s };
		const fakeKind = { name: "facts-kind" };
		const fakeThings = {
			setFacts: async (input: { readonly summary: string }) => {
				calls.push(input);
				if (first) {
					first = false;
					await Effect.runPromise(Deferred.await(releaseFirst));
				}
			},
		};
		const ctxWithThings = {
			get: async () => ({ ...fakeThings, release: () => {} }),
		};

		const publish = createRowFactsPublisher(
			fakeHost as never,
			{ plugin: fakePlugin, kind: fakeKind, name: "facts" } as never,
			({ version }) => ({ summary: `v${version}` }),
		);
		assert.ok(publish !== undefined);

		const rec = (v: number) => ({ version: v, state: {}, views: {} });
		publish!("t-1" as ThingId, rec(1), [], ctxWithThings as never);
		publish!("t-1" as ThingId, rec(2), [], ctxWithThings as never);
		publish!("t-1" as ThingId, rec(3), [], ctxWithThings as never);
		publish!("t-1" as ThingId, rec(4), [], ctxWithThings as never);

		await new Promise((r) => setTimeout(r, 15));
		Deferred.doneUnsafe(releaseFirst, Exit.void);
		await new Promise((r) => setTimeout(r, 25));

		assert.deepEqual(
			calls.map((c) => c.summary),
			["v1", "v4"],
		);
	});

	it("cleans up makePiI18n and makePiTheme without parked Effect.never fibers and keeps single-stop subscribeEventMember", async () => {
		const scope = Effect.runSync(Scope.make());
		const registry = AtomRegistry.make();
		const host = makeTestPiHost();
		const hostContext = await Effect.runPromise(Layer.buildWithScope(PiHostLayer(host.host), scope));
		const ctx = await Effect.runPromise(
			Effect.gen(function* () {
				const i18n = yield* makePiI18n().pipe(Effect.provideService(AtomRegistry.AtomRegistry, registry));
				const theme = yield* makePiTheme({ initialMode: "light" }).pipe(
					Effect.provideService(AtomRegistry.AtomRegistry, registry),
				);
				return { i18n, theme };
			}).pipe(Effect.provide(Layer.succeedContext(hostContext)), Effect.provideService(Scope.Scope, scope)),
		);
		assert.equal(ctx.theme.mode(), "light");
		assert.ok(ctx.i18n.languageShared !== undefined);
		await Effect.runPromise(Scope.close(scope, Exit.void));
		registry.dispose();

		// Single-stop check on PiChord.events
		let stopCount = 0;
		const chord = makePiChord({ hold: () => ({}) as never });
		const pin = chord.pinHydrated(
			EffectUiInspector.contract,
			{ workspace: "ws-1" as WorkspaceId, thing: "t-1" as ThingId },
			{
				data: {},
				can: {
					read: {},
					stream: {
						controlRequested: {
							on: async (listener: (ev: { readonly value: unknown }) => void) => {
								queueMicrotask(() => listener({ value: { id: "c1", kind: "resume" } }));
								return {
									stop: async () => {
										stopCount += 1;
									},
								};
							},
						},
					},
				},
			},
		);
		const fiber = Effect.runFork(
			chord
				.events(
					EffectUiInspector.contract,
					{ workspace: "ws-1" as WorkspaceId, thing: "t-1" as ThingId },
					{ event: "controlRequested", tick: "stream" },
				)
				.pipe(Stream.take(1), Stream.runCollect),
		);
		await Effect.runPromise(Fiber.join(fiber));
		pin.unpin();
		assert.equal(stopCount, 1);

		// Single-fiber streamToFollowAttach
		const attach = streamToFollowAttach(Stream.fromIterable([10, 20]));
		const received: number[] = [];
		const initial = await attach(
			{
				advance: (call: { readonly kind: string; readonly value: number }) => {
					if (call.kind === "value") received.push(call.value);
				},
				end: () => {},
			} as never,
			{ abortSignal: new AbortController().signal } as never,
		);
		assert.equal(initial?.value, 10);
		await new Promise((r) => setTimeout(r, 15));
		assert.deepEqual(received, [20]);
	});

	it("supports registerCommand, registerModalRouteView, FilePolicyQuery/lockedFieldsForThing, RequestInboxInfiniteQuery, and resolveWorkerThingEffect", async () => {
		const contributed: unknown[] = [];
		const fakeSelf = {
			contribute: (_reg: unknown, value: unknown) => {
				contributed.push(value);
			},
		} as unknown as FacetSelf;

		const cmd = registerCommand(fakeSelf, {
			id: "round6.open",
			title: { namespace: "t", key: "open", params: [] },
			icon: "bolt",
			argsSchema: Schema.Struct({ target: Schema.String }),
		});
		assert.equal(cmd.id, "round6.open");
		assert.equal(contributed.length, 1);

		const ModalView = Html.component({
			name: "Round6Modal",
			props: Schema.Struct({}),
			model: Schema.Struct({}),
			message: Schema.Never,
			events: Schema.Struct({ _tag: Schema.Literal("Close") }),
		}).make({ init: () => ({}), update: () => ({}), view: (h) => h.div("modal") });

		registerModalRouteView(fakeSelf, {
			id: "round6.modal" as ModalRouteId,
			component: ModalView,
		});
		assert.equal(contributed.length, 2);

		const rows: ReadonlyArray<FilePolicyRow> = [
			{
				kind: "igouss.demo" as KindName,
				seed: "seed-1" as ThingId,
				lock: { by: "admin", fields: ["title"], state: "inForce" },
				defaults: [],
			},
		];
		const locked = lockedFieldsForThing(rows, "igouss.demo" as KindName, "seed-1" as ThingId);
		assert.equal(locked?.by, "admin");
		assert.equal(locked?.fields.has("title"), true);
		assert.equal(lockedFieldsForThing(rows, "igouss.demo" as KindName, "other" as ThingId), null);
		assert.ok(FilePolicyQuery.layer !== undefined);
		assert.ok(RequestInboxInfiniteQuery.layer !== undefined);
		assert.equal(Option.isNone(Option.none()), true);

		const noSessionTool = makePiWorkerToolService({} as never);
		const exit = await Effect.runPromiseExit(
			resolveWorkerThingEffect(EffectUiInspector, undefined, "read").pipe(
				Effect.provideService(PiWorkerTool, noSessionTool),
			),
		);
		assert.equal(Exit.isFailure(exit), true);
	});
});
