// Pure `.ts` web facet for `igouss.effect-ui`.
// Serves `HostTierProvider` via `EffectUiHost` and watches `EffectUiDebugSinks`
// cleanly via Chord's `contribute(...)` lifecycle — zero React lifecycle hacks,
// zero `FacetHost` casts, clean Scope disposal on unload/reload.

import "../../src/web/theme.css";
import "../../src/web/theme-overlays.css";
import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	type Host,
	type PiRoamPrincipal,
	reportError,
	Translations,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { isExpectedTeardownError } from "../../src/chord/errors.ts";
import {
	createHostTier,
	type EffectUiDebugSinkFactory,
	type HostTier,
	type HostTierProvider,
} from "../../src/web/host-tier.ts";
import { EffectUiDebugSinks, EffectUiHost } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { effectUiPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	host.serve(EffectUiHost, { compose: (table) => table[0]?.value });
	host.serve(EffectUiDebugSinks, { compose: (table) => table.flatMap((item) => item.value) });

	contribute(host, effectUiPlugin.id("runtime"), (runtimeSelf) => {
		const tiers = new Map<Host<PiRoamPrincipal>, HostTier>();
		const sinksReg = runtimeSelf.registry(EffectUiDebugSinks);
		const readFactories = (): readonly EffectUiDebugSinkFactory[] => sinksReg.value ?? [];

		const provider: HostTierProvider = {
			tierFor: (pageHost) => {
				let tier = tiers.get(pageHost);
				if (tier === undefined) {
					tier = createHostTier(pageHost);
					tier.setDebugSinkFactories(readFactories());
					tiers.set(pageHost, tier);
				}
				return tier;
			},
		};

		const applyFactories = (next: readonly EffectUiDebugSinkFactory[]) => {
			for (const tier of tiers.values()) {
				tier.setDebugSinkFactories(next);
			}
		};

		runtimeSelf.open(
			async () => {
				const ac = new AbortController();
				const ctx = withAbortSignal(ac.signal, BACKGROUND_CONTEXT);
				const stops: Array<() => void> = [];
				applyFactories(readFactories());
				void sinksReg
					.watch(ctx)
					.then((handle) => {
						if (ac.signal.aborted) {
							void handle.stop();
							return;
						}
						applyFactories(handle.value ?? []);
						stops.push(() => void handle.stop());
						handle.start(async (call) => {
							if (ac.signal.aborted) return;
							if (call.kind === "value") {
								applyFactories(call.value ?? []);
							} else if (!isExpectedTeardownError(call.error, ac.signal)) {
								reportError("effect-ui: EffectUiDebugSinks watch failed", call.error, BACKGROUND_CONTEXT);
							}
						});
					})
					.catch((err) => {
						if (!isExpectedTeardownError(err, ac.signal)) {
							reportError("effect-ui: EffectUiDebugSinks watch failed", err, BACKGROUND_CONTEXT);
						}
					});

				return {
					stop: async () => {
						ac.abort();
						for (const stop of stops.splice(0, stops.length)) stop();
						const all = [...tiers.values()];
						tiers.clear();
						const results = await Promise.allSettled(all.map((t) => t.dispose()));
						for (const res of results) {
							if (res.status === "rejected") {
								reportError("effect-ui: host tier dispose failed", res.reason, BACKGROUND_CONTEXT);
							}
						}
					},
				};
			},
			async (opened) => {
				await opened.stop();
			},
		);

		runtimeSelf.contribute(EffectUiHost, provider);
	});

	self.contribute(Translations, messages.translations);
});
