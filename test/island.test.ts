import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Locator from "effect/ui/testing/Locator";
import { SmokeDoc } from "../examples/smoke-consumer/contract.ts";
import { SmokeDocConfigured, TitleEmpty } from "../examples/smoke-consumer/domain.ts";
import { SmokeDocScreen, SmokeDocSettings, SmokeDocStatus, smokeWeb } from "../examples/smoke-consumer/web.ts";
import { makePiPaneVisibility, makePiViewport } from "../src/services/environment.ts";
import { makePiRoute } from "../src/services/route.ts";
import { HtmlLocator, HtmlScene } from "../src/testing/index.ts";
import { ElanorChipMount, ElanorNoticeMount } from "../src/web/elanor.ts";
import { PiIconMount, WorkingMarkMount } from "../src/web/pi-ui.ts";

describe("island services & pure-.ts full-stack HtmlScene", () => {
	it("viewport, pane visibility, and route update reactively via Scope-managed AtomRegistry", async () => {
		await Effect.runPromise(
			Effect.gen(function* () {
				const viewport = yield* makePiViewport({ initial: false });
				assert.equal("dispose" in viewport, false);
				assert.equal(viewport.isNarrow(), false);
				viewport.setNarrow(true);
				assert.equal(viewport.isNarrow(), true);

				const pane = yield* makePiPaneVisibility(true);
				assert.equal("dispose" in pane, false);
				assert.equal(pane.isShown(), true);
				pane.setShown(false);
				assert.equal(pane.isShown(), false);

				const calls: Array<string> = [];
				const route = yield* makePiRoute<string>({
					value: "home",
					inner: [],
					go: (next) => calls.push(`go:${next}`),
					replace: (next) => calls.push(`replace:${next}`),
				});
				assert.equal("dispose" in route, false);
				assert.equal(route.value(), "home");
				route.go("settings");
				route.replace("detail");
				assert.deepEqual(calls, ["go:settings", "replace:detail"]);
				route.setRoute({
					value: "detail",
					inner: [],
					go: () => {},
					replace: () => {},
				});
				assert.equal(route.value(), "detail");
			}).pipe(Effect.provide(AtomRegistry.layer), Effect.scoped),
		);
	});

	it("renders SmokeDocSettings, handles SaveEnabled & inline Elanor.Notice on TitleEmpty rejection", async () => {
		await Effect.runPromise(
			Effect.gen(function* () {
				const scene = yield* HtmlScene.make(SmokeDocSettings, {
					workspace: "ws-1",
					thing: "doc-1",
					readOnly: false,
				});
				scene
					.expectMount(WorkingMarkMount({ working: true }))
					.loaded("doc", {
						data: { title: "Alpha", enabled: true, notes: "Hello world" },
						can: { read: true, edit: true },
					})
					.expect(HtmlLocator.role("button", { name: "Save" }))
					.toBeDisabled()
					// Empty the title and press Save -> real Command dispatched -> DomainRejected triggers Elanor.Notice!
					.type(HtmlLocator.label("Title"), "   ")
					.click(HtmlLocator.role("button", { name: "Save" }))
					.fail(smokeWeb.commands.ConfigureSmokeDoc, {
						_tag: "DomainRejected",
						command: "ConfigureSmokeDoc",
						rejection: new TitleEmpty(),
					})
					.expectMount(
						ElanorNoticeMount({
							semantic: "negative",
							title: "Validation rejected",
							detail: "Title cannot be empty.",
							closable: false,
						}),
					);
			}).pipe(Effect.scoped),
		);
	});

	it("renders SmokeDocStatus and SmokeDocScreen with inline PiUi.Icon and Elanor.Chip", async () => {
		await Effect.runPromise(
			Effect.gen(function* () {
				const statusScene = yield* HtmlScene.make(SmokeDocStatus, {
					workspace: "ws-1",
					thing: "doc-1",
				});
				statusScene
					.loaded("doc", {
						data: { title: "Alpha", enabled: true, notes: "Hello world" },
						can: { read: true, edit: true },
					})
					.expect(Locator.text("Enabled"))
					.toExist();

				const screenScene = yield* HtmlScene.make(SmokeDocScreen, {
					workspace: "ws-1",
					thing: "doc-1",
				});
				screenScene
					.expectMount(WorkingMarkMount({ working: true }))
					.loaded("doc", {
						data: { title: "Alpha", enabled: true, notes: "Hello world" },
						can: { read: true, edit: true },
					})
					.expectMount(PiIconMount({ name: "bolt" }))
					.expectMount(ElanorChipMount({ label: "Enabled", semantic: "positive", removable: false }))
					.expect(Locator.text("Alpha"))
					.toExist()
					.expect(HtmlLocator.role("button", { name: "Disable" }))
					.toBeEnabled();
			}).pipe(Effect.scoped),
		);
		void SmokeDoc;
		void SmokeDocConfigured;
	});
});
