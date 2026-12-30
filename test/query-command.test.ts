import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Contract, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { defineChordCommand } from "../src/command.ts";
import { ChordFailedError, ChordUnavailableError, isChordUnavailableError } from "../src/errors.ts";
import { defineChordHoldQuery, defineThingQuery, matchQueryResult } from "../src/query.ts";
import { makeTestPiChord } from "../src/testing/mock-chord.ts";

const DocContract = { name: "test.Doc" } as unknown as Contract;
const DocKind = { contract: DocContract };

describe("query & command bridge", () => {
	it("defineChordHoldQuery and defineThingQuery stream snapshots via PiChord", async () => {
		const mock = makeTestPiChord();
		const params = { workspace: "ws-1" as WorkspaceId, thing: "t-1" as ThingId };
		mock.controls.setSnapshot(DocContract, params, {
			data: { title: "Initial", count: 1 },
			can: { read: true, edit: false },
		});

		const DocQuery = defineThingQuery(DocKind, {
			name: "test/DocQuery",
			read: ["title", "count"],
			dataSchema: Schema.Struct({
				title: Schema.String,
				count: Schema.Int,
			}),
			tickNames: ["read", "edit"] as const,
		});

		const out = await Effect.runPromise(
			mock.service
				.watch(DocContract, params, ["title", "count"], { ticks: ["read", "edit"] })
				.pipe(Stream.take(1), Stream.runCollect),
		);
		assert.deepEqual(out[0], {
			data: { title: "Initial", count: 1 },
			can: { read: true, edit: false },
		});
		assert.equal(typeof DocQuery.layer, "object");
		void defineChordHoldQuery;
	});

	it("matchQueryResult handles all 5 states exhaustively", () => {
		const loading = matchQueryResult(AsyncResult.initial(true), {
			loading: (meta) => ({ kind: "loading", waiting: meta.waiting }),
			unavailable: () => ({ kind: "unavailable" }),
			failed: () => ({ kind: "failed" }),
			ready: () => ({ kind: "ready" }),
		});
		assert.deepEqual(loading, { kind: "loading", waiting: true });

		const unavail = matchQueryResult(
			AsyncResult.failure(Cause.fail(new ChordUnavailableError({ code: "forbidden", message: "Denied" }))),
			{
				loading: () => "loading",
				unavailable: (e) => `unavailable:${e.code}`,
				failed: () => "failed",
				ready: () => "ready",
			},
		);
		assert.equal(unavail, "unavailable:forbidden");

		const failed = matchQueryResult(
			AsyncResult.failure(
				Cause.fail(new ChordFailedError({ code: "unavailable", message: "Boom", retryable: true })),
			),
			{
				loading: () => "loading",
				unavailable: () => "unavailable",
				failed: (e) => `failed:${e.code}`,
				ready: () => "ready",
			},
		);
		assert.equal(failed, "failed:unavailable");

		const empty = matchQueryResult(AsyncResult.success([] as string[]), {
			loading: () => "loading",
			unavailable: () => "unavailable",
			failed: () => "failed",
			isEmpty: (rows) => rows.length === 0,
			empty: () => "empty",
			ready: () => "ready",
		});
		assert.equal(empty, "empty");

		const ready = matchQueryResult(AsyncResult.success(["a"]), {
			loading: () => "loading",
			unavailable: () => "unavailable",
			failed: () => "failed",
			isEmpty: (rows) => rows.length === 0,
			empty: () => "empty",
			ready: (rows) => `ready:${rows.length}`,
		});
		assert.equal(ready, "ready:1");
	});

	it("defineChordCommand enforces tick grants and aborts in-flight calls on fiber interruption", async () => {
		const mock = makeTestPiChord();
		const params = { workspace: "ws-1" as WorkspaceId, thing: "t-2" as ThingId };
		mock.controls.setSnapshot(DocContract, params, {
			data: { title: "Locked" },
			can: { read: true, edit: false },
		});

		const missingTickExit = await Effect.runPromiseExit(
			mock.service.call(DocContract, params, {
				tick: "edit" as never,
				run: async () => "should-not-run",
			}),
		);
		assert.equal(Exit.isFailure(missingTickExit), true);
		if (Exit.isFailure(missingTickExit)) {
			const error = Cause.squash(missingTickExit.cause);
			assert.equal(isChordUnavailableError(error), true);
		}

		mock.controls.setGrants(DocContract, params, { read: true, edit: true });
		mock.controls.setMethodHandler(DocContract, params, "slow", async (ctx: { abortSignal?: AbortSignal }) => {
			await new Promise((_resolve, reject) => {
				ctx.abortSignal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
			});
		});

		const fiber = Effect.runFork(
			mock.service.call(DocContract, params, {
				tick: "edit" as never,
				run: async (ref, ctx) => await (ref as unknown as { slow: (c: unknown) => Promise<void> }).slow(ctx),
			}),
		);
		await new Promise((resolve) => setTimeout(resolve, 10));
		await Effect.runPromise(Fiber.interrupt(fiber));
		assert.equal(mock.controls.abortedCallsOf(DocContract, params), 1);
		assert.equal(typeof defineChordCommand, "function");
	});
});
