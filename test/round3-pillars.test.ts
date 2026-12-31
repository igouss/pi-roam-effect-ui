// Round 3 integration suite (Pillars 1–3):
// 1. Host registries (`watchHostRegistry` / `defineRegistryQuery`), `PiConnection` -> `Query.Connectivity`, & `PiTheme`
// 2. `defineRemoteContract` / `markNeverLingers`
// 3. `defineChordPagedList` (0-arg `more(ctx)`) & `defineChordInfiniteQuery`

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	createHost,
	type Facet,
	listOf,
	method,
	obj,
	type PiRoamPrincipal,
	plugin,
	Server,
	str,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as CommandUi from "effect/ui/Command";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
// @ts-expect-error -- jsdom has no bundled .d.ts in devDependencies
import { JSDOM } from "jsdom";
import { defineRegistryQuery, watchHostRegistry } from "../src/chord/registry.ts";
import { defineRemoteContract } from "../src/chord/types.ts";
import { makePiChord, PiChord } from "../src/chord.ts";
import { defineChordInfiniteQuery, defineChordPagedList } from "../src/query-lists.ts";
import { PiConnectionShared } from "../src/services/connection.ts";
import { PiHostLayer } from "../src/services/host.ts";
import { PiThemeShared } from "../src/services/theme.ts";
import { makeTestPiLayer } from "../src/testing/index.ts";

const p = plugin("igouss.round3-test");

describe("Round 3 — Pillar 1: PiConnection -> Query.Connectivity, PiTheme, & watchHostRegistry", () => {
	it("updates PiConnectionShared, PiThemeShared, and Query.Connectivity reactively", async () => {
		const pi = makeTestPiLayer({ initialConnection: "waiting", initialThemeMode: "light" });
		try {
			const seenOnline: boolean[] = [];
			const unsub = pi.connection.service.connectivitySignal.subscribe((online) => {
				seenOnline.push(online);
			});

			assert.equal(pi.atomRegistry.get(PiConnectionShared.atom), "waiting");
			assert.equal(pi.atomRegistry.get(PiThemeShared.atom).mode, "light");
			assert.equal(pi.connection.service.connectivitySignal.get(), false);

			let fetches = 0;
			class CounterQuery extends Query.Service<CounterQuery>()("round3/Counter", {
				success: Schema.Int,
				staleTime: 0,
			}) {
				static readonly layer = this.toLayer(() => Effect.sync(() => ++fetches));
			}

			const env = Layer.merge(pi.layer, CounterQuery.layer);
			await Effect.runPromise(
				Effect.gen(function* () {
					const fiber = yield* CounterQuery.changes({}).pipe(Stream.runDrain, Effect.forkChild);
					yield* Effect.sleep("20 millis");
					assert.equal(fetches, 1);
					// Offline -> online transition triggers Query.Connectivity refetch on stale watched entry!
					pi.connection.setState("connected");
					pi.theme.setMode("dark");
					yield* Effect.sleep("20 millis");
					assert.equal(fetches, 2);
					assert.equal(pi.atomRegistry.get(PiConnectionShared.atom), "connected");
					assert.equal(pi.atomRegistry.get(PiThemeShared.atom).mode, "dark");
					assert.deepEqual(seenOnline, [true]);
					yield* Fiber.interrupt(fiber);
				}).pipe(Effect.provide(env), Effect.scoped),
			);
			unsub();
		} finally {
			pi.dispose();
		}
	});

	it("streams live Chord registry updates via watchHostRegistry and defineRegistryQuery", async () => {
		const TestReg = p.registry<string, string>("live-flag", { version: 1 });
		const FlagCtrl = p.local("flag-ctrl", {
			version: 1,
			params: {},
			members: {
				flag: str(),
				set: method(obj({ value: str() }), str()),
			},
		});
		let setFlag!: (next: string) => void;
		const host = createHost<PiRoamPrincipal>({ onError: () => {} });
		const facet: Facet<PiRoamPrincipal> = {
			setup: (h) => {
				h.serve(TestReg, { compose: (table) => table[0]?.value ?? "empty" });
				h.serve(FlagCtrl, (_params, lSelf) => {
					const w = lSelf.writable("v1");
					const d = lSelf.derive([w], ([v]) => v);
					setFlag = (next: string) => w.set(next);
					lSelf.contribute(TestReg, d);
					return {
						flag: d,
						set: async ({ value }) => {
							w.set(value);
							return value;
						},
					};
				});
			},
		};

		await host.load([{ name: "test", facet }], BACKGROUND_CONTEXT);
		try {
			const seen: string[] = [];
			const fiber = Effect.runFork(
				watchHostRegistry(host, TestReg).pipe(
					Stream.take(2),
					Stream.runForEach((v) =>
						Effect.sync(() => {
							seen.push(v);
						}),
					),
				),
			);
			await new Promise((r) => setTimeout(r, 20));
			setFlag("v2");
			await Effect.runPromise(Fiber.join(fiber));
			assert.deepEqual(seen, ["v1", "v2"]);

			const RegQuery = defineRegistryQuery({
				name: "round3/LiveFlagQuery",
				registry: TestReg,
				schema: Schema.String,
			});
			const val = await Effect.runPromise(
				RegQuery.get({}).pipe(
					Effect.provide(Layer.mergeAll(RegQuery.layer.pipe(Layer.provide(PiHostLayer(host))), Query.layer())),
				),
			);
			assert.equal(val, "v2");
		} finally {
			await host.close(BACKGROUND_CONTEXT);
		}
	});
});

describe("Round 3 — Pillar 2: defineRemoteContract({ linger: false })", () => {
	it("releases linger:false contracts immediately on microtask end", async () => {
		const Presence = defineRemoteContract(
			p,
			"presence-check",
			{
				version: 1,
				params: {},
				hostAddress: () => Server({}),
				state: { count: str() },
				methods: {},
			},
			{ linger: false },
		);
		let released = false;
		const chord = makePiChord({
			hold: () =>
				({
					state: {
						value: { kind: "live" },
						watch: async () => ({
							value: { kind: "live" },
							closed: new Promise(() => {}),
							start: () => {},
							stop: async () => {},
						}),
					},
					count: {
						value: "1",
						watch: async () => ({
							value: "1",
							closed: new Promise(() => {}),
							start: () => {},
							stop: async () => {},
						}),
					},
					granted: new Set(),
					release: () => {
						released = true;
					},
					retry: () => {},
				}) as never,
		});

		const fiber = Effect.runFork(chord.watch(Presence, {} as never, ["count"]).pipe(Stream.take(1), Stream.runDrain));
		await Effect.runPromise(Fiber.join(fiber));
		await Promise.resolve();
		await Promise.resolve();
		const stats = await Effect.runPromise(chord.stats());
		assert.equal(stats.lingering, 0);
		assert.equal(released, true);
	});
});

describe("Round 3 — Pillar 3: defineChordPagedList (0-arg more) & defineChordInfiniteQuery", () => {
	it("calls 0-arg more(ctx) on a real Chord host and streams expanded pages", async () => {
		const RowSchema = obj({ id: str(), label: str() });
		const ItemList = p.local("item-list", {
			version: 1,
			params: {},
			members: {
				list: listOf(RowSchema),
				more: method(),
			},
		});
		const host = createHost<PiRoamPrincipal>({ onError: () => {} });
		const facet: Facet<PiRoamPrincipal> = {
			setup: (h) => {
				h.serve(ItemList, (_params, self) => {
					const w = self.writable({
						rows: [{ id: "1", label: "First" }],
						moreAfter: true,
					});
					const list = self.derive([w], ([v]) => v);
					return {
						list: list as never,
						more: async () => {
							w.set({
								rows: [
									{ id: "1", label: "First" },
									{ id: "2", label: "Second" },
								],
								moreAfter: false,
							});
							return null;
						},
					};
				});
			},
		};

		await host.load([{ name: "list", facet }], BACKGROUND_CONTEXT);
		try {
			const Paged = defineChordPagedList({
				name: "round3/Items",
				contract: ItemList,
				params: () => ({}),
				rowSchema: Schema.Struct({ id: Schema.String, label: Schema.String }),
			});
			const chordLayer = Layer.succeed(PiChord, makePiChord(host));
			const env = Layer.mergeAll(Paged.layer.pipe(Layer.provide(chordLayer)), Query.layer());

			const dom = new JSDOM("<!doctype html><html><body></body></html>");
			const prevDoc = globalThis.document;
			const prevWin = globalThis.window;
			const prevEvent = globalThis.Event;
			const prevCustomEvent = globalThis.CustomEvent;
			Object.assign(globalThis, {
				document: dom.window.document,
				window: dom.window,
				Event: dom.window.Event,
				CustomEvent: dom.window.CustomEvent,
			});
			const result = await Effect.runPromise(
				Effect.gen(function* () {
					const before = yield* Paged.Query.get({});
					let seen: ReadonlyArray<{
						readonly rows: ReadonlyArray<{ readonly id: string; readonly label: string }>;
						readonly moreAfter: boolean;
					}> = [];
					const watchFiber = yield* Paged.Query.changes({}).pipe(
						Stream.runForEach((res) =>
							Effect.sync(() => {
								if (res._tag === "Success") {
									seen = [...seen, res.value.data.list];
								}
							}),
						),
						Effect.forkChild,
					);
					yield* Effect.sleep("20 millis");
					const container = dom.window.document.createElement("div");
					dom.window.document.body.appendChild(container);
					let cmdStatus = "pending";
					const Trigger = Html.component({
						name: "Round3LoadMoreTrigger",
						model: Schema.Struct({}),
						message: Schema.Literals(["load", "done", "fail"]),
					}).make({
						init: () => ({}),
						update: ($, message) => {
							if (message === "load") {
								return $.run(
									CommandUi.match(Paged.LoadMore.make({}), {
										onSuccess: () => "done" as const,
										onFailure: () => "fail" as const,
									}),
								);
							}
							cmdStatus = message;
							return $.model;
						},
						view: (h) => h.div("ok"),
					});
					const mounted = yield* BrowserHost.mountEffect(Trigger, {}, container, { head: false });
					mounted.send("load");
					yield* Effect.sleep("40 millis");
					yield* Fiber.interrupt(watchFiber);
					return { before: seen[0] ?? before.data.list, after: seen.at(-1) ?? before.data.list, cmdStatus };
				}).pipe(Effect.provide(env), Effect.scoped),
			).finally(() => {
				Object.assign(globalThis, {
					document: prevDoc,
					window: prevWin,
					Event: prevEvent,
					CustomEvent: prevCustomEvent,
				});
				dom.window.close();
			});

			assert.equal(result.cmdStatus, "done");
			assert.equal(result.before.rows.length, 1);
			assert.equal(result.before.moreAfter, true);
			assert.equal(result.after.rows.length, 2);
			assert.equal(result.after.moreAfter, false);
		} finally {
			await host.close(BACKGROUND_CONTEXT);
		}
	});

	it("bridges cursor RPCs into Effect UI Query.InfiniteService", async () => {
		const PageSchema = Schema.Struct({
			items: Schema.Array(Schema.Struct({ id: Schema.String })),
			next: Schema.NullOr(Schema.Int),
		});
		const Feed = defineChordInfiniteQuery({
			name: "round3/Feed",
			contract: p.local("feed", { version: 1, params: {}, members: {} }),
			params: () => ({}),
			pageSchema: PageSchema,
			cursorSchema: Schema.Int,
			items: (page) => page.items,
			key: (item) => item.id,
			next: (last) => Option.fromNullishOr(last.next),
			staleTime: "1 minute",
			run: async (_ref, _args, cursor) => {
				const page = Option.getOrElse(cursor, () => 0);
				return page === 0
					? { items: [{ id: "a" }, { id: "b" }], next: 1 }
					: { items: [{ id: "b" }, { id: "c" }], next: null };
			},
		});
		const pi = makeTestPiLayer();
		try {
			const env = Layer.merge(Feed.layer.pipe(Layer.provide(pi.chord.layer)), Query.layer());
			const items = await Effect.runPromise(
				Effect.gen(function* () {
					yield* Feed.get({});
					const more = yield* Feed.loadMore({});
					return { items: Feed.items(more.pages), hasMore: more.hasMore };
				}).pipe(Effect.provide(env)),
			);
			assert.deepEqual(
				items.items.map((x) => x.id),
				["a", "b", "c"],
			);
			assert.equal(items.hasMore, false);
		} finally {
			pi.dispose();
		}
	});
});
