// Pure `.ts` web facet for `igouss.effect-ui-devtools`:
// - Hosts `createBrowserDevToolsSink()` inside a Chord `contribute(...)` lifecycle object
//   so `browserSink.dispose()` runs cleanly on plugin unload/reload (never React StrictMode!)
// - Streams encoded `MessageLog.WireEntry` frames over `/chord` when `streamingEnabled && recordingEnabled`
// - Subscribes to Chord `events.controlRequested` for instant push-based time-travel, resume, and dispatch
// - Registers hydrated interactive Inspector views from `./inspector-views.ts`

import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	PI_WORKSPACE,
	Translations,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { pageHold, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { EffectUiDebugSinks, registerThingPage } from "../../src/web/index.ts";
import {
	type BrowserDevToolsSinkController,
	createBrowserDevToolsSink,
	type InspectorStreamCapability,
} from "./browser-sink.ts";
import { DEFAULT_INSPECTOR_CONFIG, EffectUiInspector, type EffectUiInspectorId, InspectorView } from "./contract.ts";
import {
	INSPECTOR_READ,
	InspectorQuery,
	InspectorScreen,
	InspectorSettings,
	InspectorStatus,
	inspectorViewsLayer,
} from "./inspector-views.ts";
import { messages } from "./messages.ts";
import { effectUiDevtoolsPlugin } from "./plugin.ts";

export { InspectorQuery, InspectorScreen, InspectorSettings, InspectorStatus };

const ROOT_WS_READ = ["info"] as const;
const SINK_READ = ["config"] as const;

export default defineFacet((host, self) => {
	// TODO
});
