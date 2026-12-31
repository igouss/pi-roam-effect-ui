import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as BrowserHost from "effect/ui/html/BrowserHost";
import { createBrowserDevToolsSink } from "../plugins/effect-ui-devtools/browser-sink.ts";
import { createInspectorBackend } from "../plugins/effect-ui-devtools/server.ts";
import { DEVTOOLS_TOOL_VERBS } from "../plugins/effect-ui-devtools/worker.ts";
import { makeDebugSinkHub } from "../src/services/logging.ts";

function makeFakeRoot(session: string, path: string): BrowserHost.Controllable {
	return {
		session,
		path,
		pause: () => Effect.die("unused"),
		resume: Effect.void,
		instance: () => undefined,
	};
}

describe("DebugSinkHub explicit state", () => {
	it("retroactively binds mounted roots on attach and cleanly unregisters on detach and Scope close", async () => {
		let registered = 0;
		let unregistered = 0;
		let scopedUnregistered = 0;

		await Effect.runPromise(
			Effect.gen(function* () {
				const hub = yield* makeDebugSinkHub();
				assert.equal("dispose" in hub, false);

				hub.controllables.register(makeFakeRoot("s1", "/Root[a]"));
				assert.equal(hub.mountedRootCount(), 1);

				const detach = hub.attach({
					id: "devtools",
					controllables: {
						register: () => {
							registered += 1;
							return () => {
								unregistered += 1;
							};
						},
					},
				});
				assert.equal(registered, 1);
				assert.equal(unregistered, 0);
				assert.deepEqual(hub.attachedSinkIds(), ["devtools"]);

				detach();
				assert.equal(unregistered, 1);
				assert.deepEqual(hub.attachedSinkIds(), []);

				hub.attach({
					id: "scoped-devtools",
					controllables: {
						register: () => () => {
							scopedUnregistered += 1;
						},
					},
				});
			}).pipe(Effect.scoped),
		);
		assert.equal(scopedUnregistered, 1);
	});
});

describe("InspectorBackend & worker tool conventions", () => {
	it("registers all 13 tools with strictly kebab-case verbs", () => {
		assert.equal(DEVTOOLS_TOOL_VERBS.length, 13);
		for (const verb of DEVTOOLS_TOOL_VERBS) {
			assert.match(verb, /^[a-z0-9]+(-[a-z0-9]+)*$/);
		}
	});

	it("ingests monotonic Wire frames, preserves redacted placeholders, and gates dispatch", async () => {
		const backend = createInspectorBackend({ controlTimeoutMs: 500 });

		const ingested = backend.ingestWireBatch({
			session: "sess-1",
			app: "smoke",
			batch: [
				{
					_tag: "Mounted",
					session: "sess-1",
					seq: 1,
					at: 1000,
					instance: 1,
					path: "/SmokeDocScreen",
					component: "SmokeDocScreen",
					props: { workspace: "ws-1" },
					model: { secret: { "~redacted": true }, filter: "" },
					commands: [],
				},
				{
					_tag: "Update",
					session: "sess-1",
					seq: 2,
					at: 1010,
					instance: 1,
					path: "/SmokeDocScreen",
					component: "SmokeDocScreen",
					props: { workspace: "ws-1" },
					model: { secret: { "~redacted": true }, filter: "abc" },
					message: { _tag: "FilterChanged", query: "abc" },
					source: { _tag: "View" },
					commands: [],
				},
				// Duplicate seq must be ignored!
				{
					_tag: "Update",
					session: "sess-1",
					seq: 2,
					at: 1011,
					instance: 1,
					path: "/SmokeDocScreen",
					component: "SmokeDocScreen",
					props: { workspace: "ws-1" },
					model: { secret: { "~redacted": true }, filter: "dup" },
					message: { _tag: "FilterChanged", query: "dup" },
					source: { _tag: "View" },
					commands: [],
				},
			],
		});
		assert.deepEqual(ingested, { acceptedCount: 2, lastIngestedSeq: 2 });

		const entry = backend.getEntry({ session: "sess-1", seq: 2 }) as {
			readonly model: { readonly secret: unknown; readonly filter: string };
		};
		assert.deepEqual(entry.model.secret, { "~redacted": true });
		assert.equal(entry.model.filter, "abc");

		// Dispatch refused by default.
		await assert.rejects(() =>
			backend.requestControl({
				session: "sess-1",
				kind: "dispatch",
				instance: 1,
				messages: [],
			}),
		);

		// Enable dispatch & connect session, then round-trip an event-driven control push (zero polling!).
		backend.configure({ dispatchAllowed: true });
		backend.reportSessionMeta({ session: "sess-1", connected: true, webMcpRegistered: true });
		const pushed: Array<{ readonly id: string; readonly kind: string }> = [];
		const stopSub = backend.subscribeControlRequests((req) => {
			pushed.push({ id: req.id, kind: req.kind });
			backend.replyControlResult({ id: req.id, ok: true, result: { paused: true } });
		});
		const outcome = await backend.requestControl({
			session: "sess-1",
			kind: "show-entry",
			seq: 2,
		});
		stopSub();
		assert.equal(pushed.length, 1);
		assert.equal(pushed[0]?.kind, "show-entry");
		assert.deepEqual(outcome, { paused: true });
		assert.equal(backend.snapshot().pausedAtSeq, 2);

		// Incoming Update frame omitting `commands` and `source` is normalized cleanly.
		const normalized = backend.ingestWireBatch({
			session: "sess-1",
			app: "smoke",
			batch: [
				{
					_tag: "Update",
					session: "sess-1",
					seq: 3,
					at: 1015,
					instance: 1,
					path: "/SmokeDocScreen",
					component: "SmokeDocScreen",
					props: { workspace: "ws-1" },
					model: { secret: { "~redacted": true }, filter: "norm" },
					message: { _tag: "FilterChanged", query: "norm" },
				},
			],
		});
		assert.deepEqual(normalized, { acceptedCount: 1, lastIngestedSeq: 3 });

		// Recording disabled rejects new frames.
		backend.configure({ recordingEnabled: false });
		assert.throws(() =>
			backend.ingestWireBatch({
				session: "sess-1",
				batch: [{ _tag: "Update", session: "sess-1", seq: 4, at: 1020, instance: 1, path: "/", component: "A" }],
			}),
		);

		backend.dispose();
	});

	it("isolates state across two separate createInspectorBackend instances", () => {
		const a = createInspectorBackend();
		const b = createInspectorBackend();
		a.configure({ streamingEnabled: true, dispatchAllowed: true });
		assert.equal(a.snapshot().config.streamingEnabled, true);
		assert.equal(b.snapshot().config.streamingEnabled, false);
		assert.equal(b.snapshot().config.dispatchAllowed, false);
		a.dispose();
		b.dispose();
	});

	it("browserSink streams encoded Wire frames, redacts secrets, and drives pause/resume/dispatch", async () => {
		const backend = createInspectorBackend({ controlTimeoutMs: 500 });
		backend.configure({ recordingEnabled: true, streamingEnabled: true, dispatchAllowed: true });

		const browser = createBrowserDevToolsSink({ app: "test-app" });
		browser.setConnection({
			config: backend.snapshot().config,
			streamCap: {
				ingestWireBatch: async (input) => backend.ingestWireBatch(input),
				replyControlResult: async (input) => backend.replyControlResult(input),
				reportSessionMeta: async (input) => backend.reportSessionMeta(input),
			},
		});

		const pausedStates: Array<unknown> = [];
		let resumedCount = 0;
		const dispatched: Array<unknown> = [];
		const MsgSchema = Schema.Struct({ _tag: Schema.Literal("Ping"), count: Schema.Number });
		const ModelSchema = Schema.Struct({ secret: Schema.Redacted(Schema.String), count: Schema.Number });
		const fakeComponent = {
			definition: { name: "TestComp" },
			props: Schema.Struct({}),
			model: ModelSchema,
			message: MsgSchema,
			events: Schema.Never,
		};

		const fakeRoot: BrowserHost.Controllable = {
			session: "real-sess-1",
			path: "/TestComp",
			pause: (stateFn) =>
				Effect.sync(() => {
					pausedStates.push(stateFn("/TestComp"));
					return { fellBack: [], fallbacks: [], skipped: [], topLayer: false };
				}),
			resume: Effect.sync(() => {
				resumedCount += 1;
			}),
			instance: (id) =>
				id === 1
					? {
							instance: 1,
							path: "/TestComp",
							component: "TestComp",
							message: MsgSchema,
							dispatch: (msg) =>
								Effect.sync(() => {
									dispatched.push(msg);
									return { _tag: "Updated" as const, seq: 2 };
								}),
						}
					: undefined,
		};

		const unregister = browser.sink.controllables!.register(fakeRoot);
		browser.sink.messageLog!.record({
			_tag: "Mounted",
			session: "real-sess-1",
			seq: 1,
			at: 1000,
			instance: 1,
			path: "/TestComp",
			component: fakeComponent as never,
			props: {},
			model: { secret: Redacted.make("top-secret"), count: 1 },
			commands: [],
			events: [],
			adopted: false,
		} as never);
		await browser.flush();
		await new Promise((r) => setTimeout(r, 10));

		const stopSub = backend.subscribeControlRequests((req) => {
			void browser.handleControl(req);
		});

		const showOut = await backend.requestControl({ session: "real-sess-1", kind: "show-entry", seq: 1 });
		assert.deepEqual(showOut, { fellBack: [], fallbacks: [], skipped: [] });
		assert.equal(pausedStates.length, 1);

		await backend.requestControl({ session: "real-sess-1", kind: "resume" });
		assert.equal(resumedCount, 1);

		const dispOut = await backend.requestControl({
			session: "real-sess-1",
			kind: "dispatch",
			instance: 1,
			messages: [{ _tag: "Ping", count: 7 }],
		});
		assert.deepEqual(dispatched, [{ _tag: "Ping", count: 7 }]);
		assert.equal(
			(dispOut as unknown as { readonly outcomes: ReadonlyArray<{ readonly _tag: string }> }).outcomes[0]?._tag,
			"Updated",
		);

		const streamedEntry = backend.getEntry({ session: "real-sess-1", seq: 1 }) as {
			readonly model: { readonly secret: unknown; readonly count: number };
		};
		assert.deepEqual(streamedEntry.model, { secret: { "~redacted": true }, count: 1 });

		stopSub();
		unregister();
		browser.dispose();
		backend.dispose();
	});
});
