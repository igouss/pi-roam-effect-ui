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

function makeDevToolsSinkLifecycle(browserSink: BrowserDevToolsSinkController) {
	return function DevToolsSinkLifecycle() {
		const piWs = useWorkspace(PI_WORKSPACE, ROOT_WS_READ);
		const piWorkspaceId = piWs.kind === "ready" ? piWs.held.data.info.workspace : undefined;
		const list = useThings(PI_WORKSPACE, { kind: EffectUiInspector });
		const rawInspectorId =
			list.kind === "ready" ? (list.rows[0]?.thing as EffectUiInspectorId | undefined) : undefined;
		const inspectorId = piWorkspaceId !== undefined ? rawInspectorId : undefined;
		const hold = useThing(EffectUiInspector, piWorkspaceId ?? PI_WORKSPACE, inspectorId, SINK_READ);

		const config = hold.kind === "ready" ? hold.held.data.config : DEFAULT_INSPECTOR_CONFIG;
		const streamCap = hold.kind === "ready" ? hold.held.can.stream : undefined;

		const { setConnection, handleControl } = browserSink;
		useEffect(() => {
			setConnection({
				config,
				streamCap: streamCap as unknown as InspectorStreamCapability | undefined,
			});
		}, [config, streamCap, setConnection]);

		useEffect(() => {
			if (streamCap === undefined) return;
			const controller = new AbortController();
			const subPromise = streamCap.controlRequested.on(
				({ value }) => {
					void handleControl(value);
				},
				withAbortSignal(controller.signal, BACKGROUND_CONTEXT),
			);
			return () => {
				controller.abort();
				void subPromise.then((sub) => sub.stop()).catch(() => {});
			};
		}, [streamCap, handleControl]);

		return null;
	};
}

export default defineFacet((host, self) => {
	const browserSink = createBrowserDevToolsSink();
	self.contribute(Translations, messages.translations);
	contribute(host, effectUiDevtoolsPlugin.id("browser-sink"), (sinkSelf) => {
		sinkSelf.open(
			async () => browserSink,
			async (opened) => {
				opened.dispose();
			},
		);
		sinkSelf.contribute(EffectUiDebugSinks, [browserSink.sink]);
	});
	pageHold(self, makeDevToolsSinkLifecycle(browserSink));

	registerThingPage(self, EffectUiInspector, {
		title: messages.message("inspectorTitle"),
		icon: "monitoring",
		layer: inspectorViewsLayer,
		inspect: false,
		views: [
			{
				id: InspectorView,
				title: messages.message("inspectorView"),
				area: "main",
				read: INSPECTOR_READ,
				component: InspectorScreen,
			},
		],
		settings: {
			read: INSPECTOR_READ,
			component: InspectorSettings,
		},
		status: {
			read: INSPECTOR_READ,
			component: InspectorStatus,
		},
	});
});
