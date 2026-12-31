import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Host, Principal } from "@earendil-works/pi-roam/v1";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { acquirePageHostTier } from "../plugins/effect-ui/contract.web.ts";
import { createEffectUiPlatform, createHostTier } from "../src/platform.ts";
import { createPortalRegistry } from "../src/portal.ts";

function makeFakeHost(): Host<Principal> {
	return {
		hold: () => {
			throw new Error("unused in host tier test");
		},
	} as unknown as Host<Principal>;
}

describe("runtime reload, zero implicit globals & dynamic portals", () => {
	it("createHostTier constructs isolated tiers with zero module-global sharing", () => {
		const hostA = makeFakeHost();
		const hostB = makeFakeHost();

		const tierA = createHostTier(hostA);
		const tierB = createHostTier(hostB);

		assert.notEqual(tierA, tierB);
		assert.notEqual(tierA.chord, tierB.chord);
		assert.notEqual(tierA.debugHub, tierB.debugHub);
		assert.notEqual(tierA.atomRegistry, tierB.atomRegistry);

		// Verify tier.layer provides AtomRegistry so UiAtom.share works uniformly.
		const providedRegistry = Effect.runSync(AtomRegistry.AtomRegistry.pipe(Effect.provide(tierA.layer)));
		assert.equal(providedRegistry, tierA.atomRegistry);

		tierA.dispose();
		tierB.dispose();
	});

	it("platform.hostTierFor scopes tiers to each platform instance and disposes cleanly on reload", () => {
		const host = makeFakeHost();
		const platform1 = createEffectUiPlatform();
		const platform2 = createEffectUiPlatform();

		assert.equal(platform1.version, 2);

		const tier1 = acquirePageHostTier(host, platform1);
		const tier1Again = acquirePageHostTier(host, platform1);
		assert.equal(tier1, tier1Again);

		let sinkDetached = false;
		tier1.debugHub.attach({
			id: "reload-check",
			controllables: {
				register: () => () => {
					sinkDetached = true;
				},
			},
		});
		tier1.debugHub.controllables.register({
			session: "s1",
			path: "/Root",
			pause: () => {
				throw new Error("unused");
			},
			resume: {} as never,
			instance: () => undefined,
		});

		const tier2 = acquirePageHostTier(host, platform2);
		assert.notEqual(tier1, tier2);

		platform1.disposeHostTier(host);
		assert.equal(sinkDetached, true);

		platform2.disposeHostTier(host);
	});

	it("PortalRegistry dynamically mounts, updates reactively, and releases safely", () => {
		const registry = createPortalRegistry();
		const node1 = { id: "n1" } as unknown as HTMLElement;
		let notifications = 0;
		const unsubscribe = registry.subscribe(() => {
			notifications += 1;
		});

		const h1 = registry.mount(node1, () => "first", "TestPortal");
		assert.equal(registry.snapshot().size, 1);
		assert.equal(registry.snapshot().get(h1.id)?.render(), "first");

		h1.update(() => "second");
		assert.equal(registry.snapshot().get(h1.id)?.render(), "second");
		assert.equal(notifications, 2);

		// Idempotent release
		h1.release();
		assert.equal(registry.snapshot().size, 0);
		const afterRelease = notifications;
		h1.release();
		assert.equal(notifications, afterRelease);

		unsubscribe();
		registry.clear();
	});
});
