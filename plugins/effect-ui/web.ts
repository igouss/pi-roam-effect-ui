// Pure `.ts` web facet for `igouss.effect-ui`:
// Bundles ONLY the page-wide shared tier (`PiChord`, `AtomRegistry`, `PiI18n`,
// `PiSlots`, `DebugSinkHub`, `mountIsland`) and static Elanor-tokenized `theme.css`.

import "../../src/kit/theme.css";
import "../../src/kit/theme-overlays.css";
import { contribute, defineFacet, type Host, type Principal, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold, useHost, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { createEffectUiPlatform } from "../../src/platform.ts";
import { acquirePageHostTier, EffectUiDebugSinks, EffectUiPlatform } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { effectUiPlugin } from "./plugin.ts";

function EffectUiHostLifecycle() {
	const host = useHost();
	const platform = useRegistry(EffectUiPlatform);
	const sinks = useRegistry(EffectUiDebugSinks);
	const translations = useRegistry(Translations);
	const firstTranslationsRef = useRef(translations);

	useEffect(() => {
		if (platform === undefined) return;
		const tier = acquirePageHostTier(host as unknown as Host<Principal>, platform);
		tier.setDebugSinks(sinks ?? []);
	}, [host, platform, sinks]);

	useEffect(() => {
		if (platform === undefined) return;
		if (firstTranslationsRef.current === translations) return;
		firstTranslationsRef.current = translations;
		const tier = acquirePageHostTier(host as unknown as Host<Principal>, platform);
		tier.markReload();
	}, [host, platform, translations]);

	return null;
}

export default defineFacet((host, self) => {
	const platform = createEffectUiPlatform();

	host.serve(EffectUiPlatform, { compose: (table) => table[0]?.value });
	host.serve(EffectUiDebugSinks, { compose: (table) => table.flatMap((item) => item.value) });

	contribute(host, effectUiPlugin.id("platform"), (platformSelf) => {
		platformSelf.open(
			async () => platform,
			async (opened) => {
				opened.dispose();
			},
		);
		platformSelf.contribute(EffectUiPlatform, platform);
	});
	pageHold(self, EffectUiHostLifecycle);
	self.contribute(Translations, messages.translations);
});
