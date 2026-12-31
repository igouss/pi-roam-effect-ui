// Round 3 integration suite (Pillars 4–6):
// 4. Collaborative shared `texts` (`defineDomainThing`, `domainThingToolVerbs`, `PiUi.CodeText`)
// 5. `implements: Machine` invariant guard refusing `placeAtLeast`
// 6. `implementChordJob` (state + abort -> Fiber.interrupt) & `streamToFollowAttach` / `atomToFollowAttach`

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	createHost,
	editor,
	type Facet,
	method,
	obj,
	type PiRoamPrincipal,
	plugin,
	str,
	type ThingId,
	viewer,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import { atomToFollowAttach, streamToFollowAttach } from "../src/chord/follow-attach.ts";
import { PiChord } from "../src/chord.ts";
import { Aggregate, Command, defineDomainThing, Event, View } from "../src/domain/index.ts";
import { CurrentChordJob, implementChordJob } from "../src/server/jobs.ts";
import { HtmlScene, makeDomainTestHarness } from "../src/testing/index.ts";
import { PiCodeTextMount, PiUi } from "../src/web/pi-ui.ts";
import { domainThingToolVerbs } from "../src/worker/index.ts";

const p = plugin("igouss.round3-server-test");
const label = (text: string) => ({ namespace: "igouss.round3-server-test", key: text, params: [] });

describe("Round 3 — Pillars 4 & 5: Collab texts, machine guard, & PiUi.CodeText", () => {
	const NoteId = Schema.String.pipe(Schema.brand("Round3NoteId"));
	class TitleSet extends Event("TitleSet", { title: Schema.String }) {}
	class SetTitle extends Command("SetTitle", {
		input: { noteId: NoteId, title: Schema.String },
		events: [TitleSet],
		rejects: [],
		reply: { title: Schema.String },
	}) {}
	class NoteAgg extends Aggregate("Round3Note", {
		id: NoteId,
		state: Schema.Struct({ title: Schema.String }),
		initial: { title: "Draft" },
		commands: [SetTitle],
		keyOf: (c) => c.noteId,
		decide: { SetTitle: (_s, c) => [new TitleSet({ title: c.title })] },
		evolve: { TitleSet: (_s, e) => ({ title: e.title }) },
		reply: { SetTitle: (s) => ({ title: s.title }) },
	}) {}
	class NoteView extends View("Round3NoteView", {
		from: [NoteAgg],
		key: NoteAgg,
		state: Schema.Struct({ title: Schema.String }),
		initial: { title: "Draft" },
		evolve: { TitleSet: (_v, e) => ({ title: e.title }) },
	}) {}

	const NoteThing = defineDomainThing(p, {
		name: "collab-note",
		aggregate: NoteAgg,
		idField: "noteId",
		views: { overview: NoteView },
		ticks: {
			read: { label: label("read"), atLeast: viewer },
			edit: { label: label("edit"), atLeast: editor },
		},
		texts: {
			body: { maxLength: 10_000, readTick: "read", writeTick: "edit" },
		},
	});

	it("auto-derives kebab-case read/write/edit text tools and runs harness text ops", async () => {
		const verbs = domainThingToolVerbs(NoteThing);
		assert.deepEqual(verbs, ["get-overview", "set-title", "read-body", "write-body", "edit-body"]);

		const harness = makeDomainTestHarness(NoteThing, {
			workspace: "ws-1" as WorkspaceId,
			thingId: "n-1" as ThingId,
			initialTexts: { body: "Hello world" },
		});
		const read1 = await Effect.runPromise(
			Effect.gen(function* () {
				const chord = yield* PiChord;
				return yield* chord.call(
					NoteThing.contract,
					{ workspace: "ws-1" as WorkspaceId, thing: "n-1" as ThingId } as never,
					{
						tick: "edit" as never,
						run: async (ref) => {
							const r = ref as unknown as {
								bodyEditText: (a: { edits: Array<{ old: string; new: string }> }) => Promise<{ text: string }>;
								bodyReadText: () => Promise<{ text: string }>;
							};
							await r.bodyEditText({ edits: [{ old: "world", new: "Chord" }] });
							return await r.bodyReadText();
						},
					},
				);
			}).pipe(Effect.provide(harness.layer)),
		);
		assert.equal(read1.text, "Hello Chord");
	});

	it("rejects placeAtLeast on machine kinds implementing pi.machines.machine", () => {
		assert.throws(
			() =>
				defineDomainThing(p, {
					name: "bad-machine",
					aggregate: NoteAgg,
					idField: "noteId",
					views: { overview: NoteView },
					implements: { name: "pi.machines.machine" } as never,
					placeAtLeast: editor,
					ticks: { read: { label: label("read"), atLeast: viewer } },
				}),
			/must not set placeAtLeast/,
		);
	});

	it("mounts PiUi.CodeText portal cleanly in HtmlScene", async () => {
		const Snippet = Html.component({
			name: "Round3Snippet",
			model: Schema.Struct({}),
			message: Schema.Never,
		}).make({
			init: () => ({}),
			update: ($) => $.model,
			view: (h) => PiUi.CodeText(h, { code: "const x = 1", language: "ts" }),
		});
		await Effect.runPromise(
			Effect.gen(function* () {
				const scene = yield* HtmlScene.make(Snippet, {});
				scene.expectMount(PiCodeTextMount({ code: "const x = 1", language: "ts" }));
			}).pipe(Effect.scoped),
		);
	});
});

describe("Round 3 — Pillar 6: implementChordJob & streamToFollowAttach / atomToFollowAttach", () => {
	it("runs Effect jobs with CurrentChordJob and interrupts fibers on abort()", async () => {
		const SlowJob = p.job("slow-effect-job", {
			version: 1,
			args: obj({ mode: str() }),
			result: str(),
		});
		const JobSvc = p.local("job-svc", {
			version: 1,
			params: {},
			members: {
				start: method(obj({ mode: str() }), str()),
				wait: method(obj({ id: str() }), str()),
				cancel: method(obj({ id: str() }), str()),
			},
		});
		let interrupted = false;
		const host = createHost<PiRoamPrincipal>({ onError: () => {} });
		const facet: Facet<PiRoamPrincipal> = {
			setup: (h) => {
				h.serve(JobSvc, (_params, self) => {
					const outcomes = new Map<string, Promise<unknown>>();
					const job = implementChordJob(self, SlowJob, {
						run: ({ mode }) =>
							Effect.gen(function* () {
								const info = yield* CurrentChordJob;
								if (mode === "fast") return `done:${info.jobId}`;
								return yield* Effect.never.pipe(
									Effect.onInterrupt(() =>
										Effect.sync(() => {
											interrupted = true;
										}),
									),
								);
							}),
					});
					return {
						start: async ({ mode }) => {
							const started = await Effect.runPromise(job.startEffect({ mode }));
							outcomes.set(started.id, Effect.runPromise(started.outcome()));
							return started.id;
						},
						wait: async ({ id }) => {
							const out = (await (outcomes.get(id) ?? Effect.runPromise(job.outcomeEffect(id)))) as
								| { readonly kind: "done"; readonly result: string }
								| { readonly kind: "failed"; readonly error: { readonly kind: string } };
							return out.kind === "done" ? out.result : `aborted:${out.error.kind}`;
						},
						cancel: async ({ id }) => await Effect.runPromise(job.abortEffect(id)),
					};
				});
			},
		};

		await host.load([{ name: "jobs", facet }], BACKGROUND_CONTEXT);
		try {
			const ref = await host.get(JobSvc, {}, BACKGROUND_CONTEXT);
			const fastId = await ref.start({ mode: "fast" }, BACKGROUND_CONTEXT);
			assert.equal(await ref.wait({ id: fastId }, BACKGROUND_CONTEXT), `done:${fastId}`);

			const slowId = await ref.start({ mode: "hang" }, BACKGROUND_CONTEXT);
			assert.equal(await ref.cancel({ id: slowId }, BACKGROUND_CONTEXT), "marked");
			assert.equal(interrupted, true);
			ref.release();
		} finally {
			await host.close(BACKGROUND_CONTEXT);
		}
	});

	it("feeds Chord self.follow() from Effect Stream and AtomRegistry", async () => {
		const queue = Effect.runSync(Queue.unbounded<string>());
		Effect.runSync(Queue.offer(queue, "s1"));
		const reg = AtomRegistry.make();
		const countAtom = Atom.make(10).pipe(Atom.keepAlive);
		const unmount = reg.mount(countAtom);

		const FollowSvc = p.local("follow-svc", {
			version: 1,
			params: {},
			members: {
				fromStream: str(),
				fromAtom: str(),
			},
		});
		const host = createHost<PiRoamPrincipal>({ onError: () => {} });
		const facet: Facet<PiRoamPrincipal> = {
			setup: (h) => {
				h.serve(FollowSvc, (_params, self) => {
					const s = self.follow(streamToFollowAttach(Stream.fromQueue(queue)));
					const a = self.follow(
						atomToFollowAttach(
							reg,
							Atom.make((get) => String(get(countAtom))),
						),
					);
					return {
						fromStream: s,
						fromAtom: a,
					};
				});
			},
		};

		await host.load([{ name: "follow", facet }], BACKGROUND_CONTEXT);
		try {
			const ref = await host.get(FollowSvc, {}, BACKGROUND_CONTEXT);
			assert.equal(ref.fromStream.value, "s1");
			assert.equal(ref.fromAtom.value, "10");

			await Effect.runPromise(Queue.offer(queue, "s2"));
			reg.set(countAtom, 42);
			await new Promise((r) => setTimeout(r, 20));
			assert.equal(ref.fromStream.value, "s2");
			assert.equal(ref.fromAtom.value, "42");
			ref.release();
		} finally {
			unmount();
			reg.dispose();
			await host.close(BACKGROUND_CONTEXT);
		}
	});
});
