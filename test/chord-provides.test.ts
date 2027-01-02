// End-to-end verification of the 6 core capabilities Pi Roam / Chord provides to Effect
// through `igouss-effect-ui` (`src/chord/`, `src/server/`, `src/worker/`, `src/web/`,
// and `plugins/effect-ui-devtools/`):
//
//  1. Shared wire-hold multiplexing & demand-driven server lifecycle (`RemoteObject`)
//  2. Live caller identity (`Principal`), fail-closed capabilities (`ticks`), & instant revocation
//  3. Durable SQLite persistence (`kindServer` + `Documents` + `self.tx`) & scoped `effectRuntime` across reload
//  4. 3-tier topology (Server <-> Worker `defineEffectTool` <-> Web `watchHold`) & end-to-end `abortSignal` cancellation
//  5. Pi Roam OS surface: reactive host signals (`PiTheme`, `PiLanguage`, `PiConnection`) driving zero-JSX Effect UI (`HtmlScene`)
//  6. CSP-safe DevTools streaming over authenticated `/chord` & zero-mock in-process multi-host verification

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import {
	allow,
	BACKGROUND_CONTEXT,
	createHost,
	defineFacet,
	deny,
	editor,
	FALLBACK_THEMES,
	int,
	memoryLinkPair,
	method,
	obj,
	type PiRoamPrincipal,
	plugin,
	Server,
	Session,
	type SessionId,
	str,
	viewer,
	withAbortSignal,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { kindServer, runTool } from "@earendil-works/pi-roam/v1/testing";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { KindTools } from "@earendil-works/pi-roam/v1/worker/harness";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import { EffectUiInspector } from "../plugins/effect-ui-devtools/contract.ts";
import devtoolsServer from "../plugins/effect-ui-devtools/server.ts";
import devtoolsWorker from "../plugins/effect-ui-devtools/worker.ts";
import {
	ChordFailedError,
	ChordUnavailableError,
	callHold,
	makeChordQuery,
	PiHost,
	subscribeEvent,
	watchHold,
} from "../src/chord/index.ts";
import { effectRuntime } from "../src/server/index.ts";
import { HtmlLocator, HtmlScene, makeTestPiLayer } from "../src/testing/index.ts";
import {
	PiConnection,
	PiConnectionAtom,
	PiLanguage,
	PiLanguageAtom,
	PiTheme,
	PiThemeAtom,
} from "../src/web/host-tier.ts";
import { callWorkerThingMethod, defineEffectTool } from "../src/worker/index.ts";

const capPlugin = plugin("igouss.chord-provides-test");
const ClientHostKind = capPlugin.hostKind("client");
const msg = (key: string) => ({ namespace: "igouss.chord-provides-test", key, params: [] });

const makeConnectedHost = async (
	t: TestContext,
	server: ReturnType<typeof createHost<PiRoamPrincipal>>,
	principal: PiRoamPrincipal,
) => {
	const client = createHost<PiRoamPrincipal>({
		principal,
		address: ClientHostKind(),
		onError: () => {},
	});
	t.after(async () => {
		await client.close(BACKGROUND_CONTEXT);
	});
	await client.load([], BACKGROUND_CONTEXT);
	const [serverLink, clientLink] = memoryLinkPair();
	server.accept(serverLink, { principal }, BACKGROUND_CONTEXT);
	client.connect(clientLink, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);
	return client;
};

describe("What Pi Roam / Chord provides to Effect (via `igouss-effect-ui`)", () => {
	// 1. Shared wire-hold multiplexing & demand-driven server lifecycle
	it("1. multiplexes multiple Effect streams, queries, and RPCs onto ONE shared `RemoteObject` and tears down on release", async (t) => {
		const SharedCounter = capPlugin.remote("shared-counter", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { count: int() },
			methods: { inc: method(int(), int()) },
			events: { changed: int() },
		});

		let openCount = 0;
		let closeCount = 0;
		let count = 0;

		const server = createHost<PiRoamPrincipal>({
			principal: { kind: "server" },
			address: Server(),
			onError: () => {},
		});
		t.after(async () => {
			await server.close(BACKGROUND_CONTEXT);
		});
		const rep = await server.load(
			[
				{
					name: "igouss.chord-provides-test",
					facet: defineFacet((host) => {
						host.serve(SharedCounter, (_params, _caller, self) => {
							self.open(
								async () => {
									openCount += 1;
									return undefined;
								},
								() => {
									closeCount += 1;
								},
							);
							const countW = self.writable(count);
							const changed = self.events<number>();
							return {
								count: self.derive([countW], ([v]) => v),
								changed,
								inc: async (by: number) => {
									count += by;
									countW.set(count);
									changed.emit(count);
									return count;
								},
							};
						});
					}),
				},
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(rep.failed, []);

		const client = await makeConnectedHost(t, server, {
			kind: "person",
			person: "p-mux" as never,
			name: "Mux User",
		});
		const hostLayer = Layer.succeed(PiHost, client);

		const CounterQuery = makeChordQuery("provides/shared-counter", {
			contract: SharedCounter,
			args: { id: Schema.String },
			params: ({ id }) => ({ id }),
			read: ["count"] as const,
			linger: false,
		});
		const queryLayer = CounterQuery.live.pipe(
			Layer.provideMerge(
				Query.layer({ idleTimeToLive: "0 millis" }).pipe(Layer.provideMerge(Reactivity.layer)),
			),
			Layer.provide(hostLayer),
			Layer.provide(Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler())),
		);

		// Start 2 independent `watchHold` streams + 1 `subscribeEvent` stream simultaneously.
		const w1 = Effect.runPromise(
			watchHold(SharedCounter, { id: "c1" }, { read: ["count"] }).pipe(
				Stream.take(2),
				Stream.runCollect,
				Effect.provide(hostLayer),
			),
		);
		const w2 = Effect.runPromise(
			watchHold(SharedCounter, { id: "c1" }, { read: ["count"] }).pipe(
				Stream.take(2),
				Stream.runCollect,
				Effect.provide(hostLayer),
			),
		);
		const ev = Effect.runPromise(
			subscribeEvent(SharedCounter, { id: "c1" }, "changed").pipe(
				Stream.take(1),
				Stream.runCollect,
				Effect.provide(hostLayer),
			),
		);

		await new Promise((r) => setTimeout(r, 40));

		// Also read through `makeChordQuery` and mutate via `callHold`.
		const qSnap = await Effect.runPromise(
			CounterQuery.get({ id: "c1" }).pipe(Effect.provide(queryLayer)),
		);
		assert.equal(qSnap.data.count, 0);

		const nextVal = await Effect.runPromise(
			callHold<typeof SharedCounter, "inc", number>(SharedCounter, { id: "c1" }, "inc", 9).pipe(
				Effect.provide(hostLayer),
			),
		);
		assert.equal(nextVal, 9);

		const [s1, s2, events] = await Promise.all([w1, w2, ev]);
		assert.equal(s1[1]?.data.count, 9);
		assert.equal(s2[1]?.data.count, 9);
		assert.deepEqual(events, [9]);

		// All 5 Effect consumers multiplexed onto ONE server object!
		assert.equal(openCount, 1);

		// Once all Effect scopes finish, Chord automatically tears down the server object.
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(closeCount, 1);
	});

	// 2. Live identity (Principal), fail-closed ticks, & instant revocation
	it("2. enforces real `Principal` identity, fail-closed `ticks`, and live revocation with `ChordUnavailableError`", async (t) => {
		const PolicyContract = capPlugin.remote("auth-policy", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			state: { aliceAllowed: int() },
		});
		const VaultContract = capPlugin.remote("auth-vault", {
			version: 1,
			hostAddress: () => Server(),
			params: { id: str() },
			admission: obj({ role: str(), callerName: str() }),
			ticks: {
				edit: { gives: ["writeSecret"] as const },
			},
			state: { secret: str(), seenAs: str() },
			methods: {
				writeSecret: method(str(), str()),
			},
		});

		let setAliceAllowed: ((v: number) => void) | undefined;
		const server = createHost<PiRoamPrincipal>({
			principal: { kind: "server" },
			address: Server(),
			onError: () => {},
		});
		t.after(async () => {
			await server.close(BACKGROUND_CONTEXT);
		});

		const rep = await server.load(
			[
				{
					name: "igouss.chord-provides-test",
					facet: defineFacet((host) => {
						host.serve(PolicyContract, (_params, _caller, self) => {
							const allowedW = self.writable(1);
							setAliceAllowed = (v) => allowedW.set(v);
							return { aliceAllowed: self.derive([allowedW], ([v]) => v) };
						});
						host.serve(
							VaultContract,
							(_params, _caller, admission, self) => {
								const secretW = self.writable("top-secret");
								return {
									secret: self.derive([secretW], ([v]) => v),
									seenAs: self.derive([secretW], () => `${admission.callerName}:${admission.role}`),
									writeSecret: async (next: string) => {
										secretW.set(next);
										return next;
									},
								};
							},
							{
								admit: (_params, caller, self) => {
									const policy = self.get(PolicyContract, { id: "p" });
									return self.derive([policy.aliceAllowed], ([aliceAllowed]) => {
										const name = caller.kind === "person" ? caller.name : caller.kind;
										if (name === "Alice") {
											return aliceAllowed === 1
												? allow({ role: "editor", callerName: name, granted: ["edit"] })
												: deny("Alice revoked");
										}
										return allow({ role: "viewer", callerName: name, granted: [] });
									});
								},
							},
						);
					}),
				},
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(rep.failed, []);

		const aliceClient = await makeConnectedHost(t, server, {
			kind: "person",
			person: "p-alice" as never,
			name: "Alice",
		});
		const bobClient = await makeConnectedHost(t, server, {
			kind: "person",
			person: "p-bob" as never,
			name: "Bob",
		});

		// Bob (Viewer) sees real Principal identity, fail-closed `can.edit !== true`, and cannot call `writeSecret`.
		const bobSnap = await Effect.runPromise(
			watchHold(VaultContract, { id: "v1" }, { read: ["secret", "seenAs"] }).pipe(
				Stream.take(1),
				Stream.runCollect,
				Effect.provide(Layer.succeed(PiHost, bobClient)),
			),
		);
		assert.equal(bobSnap[0]?.data.seenAs, "Bob:viewer");
		assert.equal(bobSnap[0]?.can.edit === true, false);

		const bobWriteExit = await Effect.runPromiseExit(
			callHold(VaultContract, { id: "v1" }, "writeSecret", "hack").pipe(
				Effect.provide(Layer.succeed(PiHost, bobClient)),
			),
		);
		assert.equal(bobWriteExit._tag, "Failure");
		const bobErr = bobWriteExit.cause.reasons[0];
		assert.ok(bobErr !== undefined && bobErr._tag === "Fail");
		assert.ok(
			bobErr.error instanceof ChordFailedError || bobErr.error instanceof ChordUnavailableError,
		);

		// Alice (Editor) has `can.edit === true`, then live revocation terminates her stream with `ChordUnavailableError`.
		const aliceReady = await Effect.runPromise(Deferred.make<void>());
		const aliceWatch = Effect.runPromiseExit(
			watchHold(VaultContract, { id: "v1" }, { read: ["secret", "seenAs"] }).pipe(
				Stream.runForEach((snap) =>
					Effect.gen(function* () {
						assert.equal(snap.data.seenAs, "Alice:editor");
						assert.equal(snap.can.edit === true, true);
						yield* Deferred.succeed(aliceReady, undefined);
					}),
				),
				Effect.provide(Layer.succeed(PiHost, aliceClient)),
			),
		);
		await Effect.runPromise(Deferred.await(aliceReady));
		setAliceAllowed?.(0);
		const aliceExit = await aliceWatch;
		assert.equal(aliceExit._tag, "Failure");
		const aliceErr = aliceExit.cause.reasons[0];
		assert.ok(aliceErr !== undefined && aliceErr._tag === "Fail");
		assert.ok(aliceErr.error instanceof ChordUnavailableError);
	});

	// 3. Durable SQLite persistence (`kindServer` + `thingValue`) & scoped `effectRuntime`
	it("3. persists SQLite state via `thingValue` across `kindServer.reload()` and cycles `effectRuntime` cleanly", async (t) => {
		const NoteKind = capPlugin.thing("durable-note", {
			version: 1,
			input: obj({ initialText: str() }),
			state: { text: str() },
			methods: {
				setText: method(str(), str()),
			},
			ticks: {
				read: { label: msg("note.read"), atLeast: viewer, gives: ["text"] as const },
				edit: { label: msg("note.edit"), atLeast: editor, gives: ["setText"] as const },
			},
		});

		const NoteValue = capPlugin.thingValue(NoteKind, "durable-note-body", {
			version: 1,
			schema: obj({ text: str() }),
			empty: { text: "" },
		});

		let runtimeOpens = 0;
		let runtimeCloses = 0;

		const noteServer = defineFacet((host) => {
			const rt = effectRuntime(
				host,
				"note-rt",
				Layer.effectDiscard(
					Effect.acquireRelease(
						Effect.sync(() => {
							runtimeOpens += 1;
						}),
						() =>
							Effect.sync(() => {
								runtimeCloses += 1;
							}),
					),
				),
			);

			thingServer(host, NoteKind, {
				values: [NoteValue],
				making: async ({ thing, input }, ctx) => {
					await NoteValue.start(thing, { text: input.initialText }, ctx);
				},
				implement: ({ thing, self }) => {
					const valAt = NoteValue.at(self, thing);
					return {
						text: () => self.derive([valAt.value], ([s]) => s.text),
						setText: (nextText: string, ctx) =>
							rt.run(
								ctx,
								Effect.promise(async () => {
									await valAt.update(() => ({ text: nextText }), ctx);
									return nextText;
								}),
							),
					};
				},
			});
		});

		const n = await kindServer(
			{ name: "igouss.chord-provides-test", root: ".", server: noteServer },
			NoteKind,
			BACKGROUND_CONTEXT,
		);
		t.after(async () => {
			await n.close();
		});

		const ws = await n.workspace("01a2ca69-c182-70d2-a0ac-86c2d27d8b21" as SessionId);
		const noteId = await n.thingIn(ws, "My Note", { initialText: "v1" });
		const owner = await n.person("Owner", ws);

		// Write through `effectRuntime` + `thingValue` to real SQLite.
		await n.holding(owner, ws, noteId, async (ref, ctx) => {
			assert.ok(ref.setText !== undefined);
			const updated = await ref.setText("persisted-v2", ctx);
			assert.equal(updated, "persisted-v2");
		});
		assert.equal(runtimeOpens, 1);

		// Live server reload preserves SQLite state!
		await n.reload();

		await n.holding(owner, ws, noteId, async (ref) => {
			assert.ok(ref.text !== undefined);
			assert.equal(ref.text.value, "persisted-v2");
		});

		// Closing the server disposes the scoped `effectRuntime` cleanly.
		await n.close();
		assert.ok(runtimeCloses >= 1);
	});

	// 4. 3-tier topology (Server <-> Worker `defineEffectTool` <-> Web `watchHold`) & end-to-end `abortSignal`
	it("4. bridges Server <-> Worker `defineEffectTool` <-> Web `watchHold` and cancels fibers on `abortSignal`", async (t) => {
		const TaskKind = capPlugin.thing("tri-tier-task", {
			version: 1,
			input: obj({ title: str() }),
			state: { title: str() },
			methods: {
				rename: method(str(), str()),
			},
			ticks: {
				read: { label: msg("task.read"), atLeast: viewer, gives: ["title"] as const },
				edit: { label: msg("task.edit"), atLeast: editor, gives: ["rename"] as const },
			},
		});
		const TaskValue = capPlugin.thingValue(TaskKind, "tri-tier-task-doc", {
			version: 1,
			schema: obj({ title: str() }),
			empty: { title: "" },
		});

		const taskServer = defineFacet((host) => {
			thingServer(host, TaskKind, {
				values: [TaskValue],
				making: async ({ thing, input }, ctx) => {
					await TaskValue.start(thing, { title: input.title }, ctx);
				},
				implement: ({ thing, self }) => {
					const valAt = TaskValue.at(self, thing);
					return {
						title: () => self.derive([valAt.value], ([s]) => s.title),
						rename: async (next: string, ctx) => {
							await valAt.update(() => ({ title: next }), ctx);
							return next;
						},
					};
				},
			});
		});

		let interruptFinalizerRan = false;
		const makeRenameTool = (hereRef: Awaited<ReturnType<typeof workerHost.get<typeof Workspace>>>) =>
			defineEffectTool({
				name: "rename-task",
				description: "Renames a task thing over Chord",
				input: Schema.Struct({
					thing: Schema.String,
					title: Schema.String,
				}),
				output: Schema.Struct({ renamed: Schema.String }),
				run: ({ thing, title }) =>
					callWorkerThingMethod(
						TaskKind,
						{ here: hereRef } as never,
						{ thing: thing as never },
						"rename",
						title,
					).pipe(Effect.map((renamed) => ({ renamed }))),
			});

		const slowTool = defineEffectTool({
			name: "slow-op",
			description: "Waits forever until aborted",
			input: Schema.Struct({}),
			output: Schema.Struct({}),
			run: () =>
				Effect.never.pipe(
					Effect.onInterrupt(() =>
						Effect.sync(() => {
							interruptFinalizerRan = true;
						}),
					),
				),
		});

		const n = await kindServer(
			{ name: "igouss.chord-provides-test", root: ".", server: taskServer },
			TaskKind,
			BACKGROUND_CONTEXT,
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b22" as SessionId;
		const workerHost = createHost<PiRoamPrincipal>({
			address: Session({ session }),
			principal: { kind: "worker", session },
			onError: () => {},
		});
		const webHost = createHost<PiRoamPrincipal>({
			address: ClientHostKind(),
			principal: { kind: "person", person: "p-web" as never, name: "Web User" },
			onError: () => {},
		});
		t.after(async () => {
			try {
				await webHost.close(BACKGROUND_CONTEXT);
			} finally {
				try {
					await workerHost.close(BACKGROUND_CONTEXT);
				} finally {
					await n.close();
				}
			}
		});

		const ws = await n.workspace(session);
		const taskId = await n.thingIn(ws, "Task 1", { title: "Initial" });
		await n.role(ws, taskId, { kind: "person", person: "p-web" as never }, "editor");

		// Connect Worker & Web hosts to the real SQLite `kindServer`!
		await workerHost.load([], BACKGROUND_CONTEXT);
		await webHost.load([], BACKGROUND_CONTEXT);
		const [sw, cw] = memoryLinkPair();
		n.host.accept(sw, { principal: { kind: "worker", session } }, BACKGROUND_CONTEXT);
		workerHost.connect(cw, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		const [sb, cb] = memoryLinkPair();
		n.host.accept(
			sb,
			{ principal: { kind: "person", person: "p-web" as never, name: "Web User" } },
			BACKGROUND_CONTEXT,
		);
		webHost.connect(cb, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		// Web watches the Task live via `watchHold`.
		const webWatchPromise = Effect.runPromise(
			watchHold(TaskKind.contract, { workspace: ws, thing: taskId }, { read: ["title"] }).pipe(
				Stream.take(2),
				Stream.runCollect,
				Effect.provide(Layer.succeed(PiHost, webHost)),
			),
		);
		await new Promise((r) => setTimeout(r, 40));

		// Worker executes `defineEffectTool` + `callWorkerThingMethod` -> mutates Server -> Web receives live update!
		const hereRef = await workerHost.get(Workspace, { workspace: ws }, BACKGROUND_CONTEXT);
		t.after(() => hereRef.release());
		const renameTool = makeRenameTool(hereRef);
		const workerCtx = withChordHost(workerHost, BACKGROUND_CONTEXT);
		const toolRes = JSON.parse(
			await runTool(
				{ tools: [renameTool] },
				"rename-task",
				{ thing: taskId, title: "Renamed-By-Agent" },
				workerCtx,
			),
		);
		assert.deepEqual(toolRes, { renamed: "Renamed-By-Agent" });

		const webSnapshots = await webWatchPromise;
		assert.equal(webSnapshots[0]?.data.title, "Initial");
		assert.equal(webSnapshots[1]?.data.title, "Renamed-By-Agent");

		// End-to-end cancellation: aborting tool `AbortSignal` interrupts Effect fiber & rethrows abort.
		const ac = new AbortController();
		setTimeout(() => ac.abort(new Error("user-cancelled")), 15);
		await assert.rejects(
			runTool({ tools: [slowTool] }, "slow-op", {}, withAbortSignal(ac.signal, workerCtx)),
			/user-cancelled|Aborted/,
		);
		assert.equal(interruptFinalizerRan, true);
	});

	// 5. Pi Roam OS surface: reactive host signals & zero-JSX pure-.ts Effect UI
	it("5. drives pure-`.ts` Effect UI reactively from Pi Roam host signals (`PiTheme`, `PiLanguage`, `PiConnection`)", async () => {
		const BadgeMsg = Schema.Union([Schema.TaggedStruct("Noop", {})]);
		const HostSignalsBadge = Html.component({
			name: "HostSignalsBadge",
			props: Schema.Struct({}),
			model: Schema.Struct({}),
			message: BadgeMsg,
			reads: {
				theme: PiTheme,
				lang: PiLanguage,
				conn: PiConnection,
			},
		}).make({
			init: () => ({}),
			update: ($) => $,
			view: (h) =>
				h.div
					.attr("role", "status")
					.children(
						`${h.reads.theme.mode}|${h.reads.lang === undefined ? "none" : "loaded"}|${h.reads.conn}`,
					),
		});

		const layer = makeTestPiLayer();
		await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					// 1. Live `AtomRegistry` host-signal updates propagate to subscribers.
					const registry = yield* AtomRegistry.AtomRegistry;
					registry.set(PiThemeAtom, FALLBACK_THEMES.light);
					const seenThemes: Array<string> = [];
					const unsub = registry.subscribe(PiThemeAtom, (t) => seenThemes.push(t.mode));
					registry.set(PiThemeAtom, FALLBACK_THEMES.dark);
					registry.set(PiThemeAtom, FALLBACK_THEMES.light);
					registry.set(PiLanguageAtom, undefined);
					registry.set(PiConnectionAtom, "waiting");
					unsub();
					assert.deepEqual(seenThemes, ["dark", "light"]);
					assert.equal(registry.get(PiConnectionAtom), "waiting");

					// 2. Pure-`.ts` Effect UI component reads PiTheme / PiLanguage / PiConnection reactively in `HtmlScene`.
					const s = yield* HtmlScene.make(HostSignalsBadge, {});
					s.shared(PiTheme, FALLBACK_THEMES.light)
						.shared(PiLanguage, undefined)
						.shared(PiConnection, "connected")
						.expect(HtmlLocator.role("status"))
						.toHaveText("light|none|connected");

					s.shared(PiTheme, FALLBACK_THEMES.dark)
						.shared(PiConnection, "waiting")
						.expect(HtmlLocator.role("status"))
						.toHaveText("dark|none|waiting");
				}).pipe(Effect.provide(layer)),
			),
		);
	});

	// 6. CSP-safe DevTools streaming over authenticated `/chord` (zero mocks, zero localhost TCP)
	it("6. streams live Effect UI DevTools sessions over authenticated `/chord` into worker inspection tools", async (t) => {
		const n = await kindServer(
			{ name: "igouss.effect-ui-devtools", root: ".", server: devtoolsServer },
			EffectUiInspector,
			BACKGROUND_CONTEXT,
		);
		const session = "01a2ca69-c182-70d2-a0ac-86c2d27d8b23" as SessionId;
		const workerHost = createHost<PiRoamPrincipal>({
			address: Session({ session }),
			principal: { kind: "worker", session },
			onError: () => {},
		});
		const browserHost = createHost<PiRoamPrincipal>({
			address: ClientHostKind(),
			principal: { kind: "person", person: "p-dev" as never, name: "Dev" },
			onError: () => {},
		});
		t.after(async () => {
			try {
				await browserHost.close(BACKGROUND_CONTEXT);
			} finally {
				try {
					await workerHost.close(BACKGROUND_CONTEXT);
				} finally {
					await n.close();
				}
			}
		});

		const ws = await n.workspace(session);
		const inspectorId = await n.things.make(
			{
				kind: EffectUiInspector.name,
				name: "Effect UI Inspector",
				workspace: n.pi,
				input: {},
				by: { kind: "plugin", plugin: "igouss.effect-ui-devtools" as never },
			},
			BACKGROUND_CONTEXT,
		);
		await n.role(n.pi, n.pi, { kind: "agent", session }, "viewer");
		await n.role(n.pi, inspectorId, { kind: "person", person: "p-dev" as never }, "editor");

		const loadRep = await workerHost.load(
			[
				{
					name: "pi.harness",
					facet: defineFacet((host) => {
						host.serve(KindTools, {
							compose: (table) =>
								new Map(
									table.flatMap((entry) =>
										entry.value.map((item) => [item.kind, { ...entry, value: item }]),
									),
								),
						});
					}),
				},
				{ name: "igouss.effect-ui-devtools", facet: devtoolsWorker },
			],
			BACKGROUND_CONTEXT,
		);
		assert.deepEqual(loadRep.failed, []);
		await browserHost.load([], BACKGROUND_CONTEXT);

		const [sw, cw] = memoryLinkPair();
		n.host.accept(sw, { principal: { kind: "worker", session } }, BACKGROUND_CONTEXT);
		workerHost.connect(cw, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		const [sb, cb] = memoryLinkPair();
		n.host.accept(
			sb,
			{ principal: { kind: "person", person: "p-dev" as never, name: "Dev" } },
			BACKGROUND_CONTEXT,
		);
		browserHost.connect(cb, { principal: { kind: "server" } }, BACKGROUND_CONTEXT);

		// Browser pushes a live WireEntry batch over `/chord` (zero localhost TCP ports!).
		const ingestRes = await Effect.runPromise(
			callHold<
				typeof EffectUiInspector.contract,
				"ingestWireBatch",
				{ acceptedCount: number; lastIngestedSeq: number }
			>(EffectUiInspector.contract, { workspace: n.pi, thing: inspectorId }, "ingestWireBatch", {
				session: "page-1:StudioMain",
				app: "StudioMain",
				batch: [
					{
						_tag: "SessionStarted",
						seq: 1,
						at: 1_700_000_000_000,
						session: "page-1:StudioMain",
						app: "StudioMain",
					},
					{
						_tag: "Mounted",
						seq: 2,
						at: 1_700_000_000_001,
						session: "page-1:StudioMain",
						path: "/StudioMain[0]",
						instance: 0,
						component: "StudioMain",
						props: {},
						model: { ready: true },
						queries: {},
						commands: [],
						events: [],
						adopted: false,
						boundary: 0,
					},
				],
			}).pipe(Effect.provide(Layer.succeed(PiHost, browserHost))),
		);
		assert.equal(ingestRes.acceptedCount, 2);

		// Worker agent inspects the live session over `/chord` via `list-sessions`!
		const hereRef = await workerHost.get(Workspace, { workspace: ws }, BACKGROUND_CONTEXT);
		try {
			const toolsReg = await workerHost.registry(KindTools, BACKGROUND_CONTEXT);
			const dtDecl = toolsReg.value.get(EffectUiInspector.name)?.value;
			assert.ok(dtDecl !== undefined);
			const dtPart = { tools: dtDecl.tools({ here: hereRef } as never) };
			const toolCtx = withChordHost(workerHost, BACKGROUND_CONTEXT);

			const sessions = JSON.parse(await runTool(dtPart, "list-sessions", {}, toolCtx));
			assert.equal(sessions.length, 1);
			assert.equal(sessions[0]?.id, "page-1:StudioMain");
			assert.equal(sessions[0]?.app, "StudioMain");
			assert.equal(sessions[0]?.entryCount, 2);
		} finally {
			hereRef.release();
		}
	});
});
