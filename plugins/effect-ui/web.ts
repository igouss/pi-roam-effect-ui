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

export default defineFacet((host, self) => {
	// TODO
});
