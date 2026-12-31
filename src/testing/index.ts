// Headless Effect UI testing harness (`igouss-effect-ui/testing`).
// Provides `makeTestPiLayer`, `makeTestPiChord`, mock platform services, and
// re-exports zero-mock `makeDomainTestHarness` & `makeDomainWebTestLayer`.

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Query from "effect/ui/Query";
import * as Scene from "effect/ui/testing/Scene";
import * as Story from "effect/ui/testing/Story";
import * as TestQuery from "effect/ui/testing/TestQuery";
import type { IslandServices } from "../platform.ts";
import { createPortalRegistry, PortalRegistryLayer } from "../portal.ts";
import { StandardQueriesLayer } from "../query.ts";
import { ExtraStandardQueriesLayer } from "../query-lists.ts";
import { PiQueryConnectivityLive } from "../services/connection.ts";
import { PiHostLayer } from "../services/host.ts";
import { modifyState } from "../state.ts";
import { makeTestPiChord, type TestPiChord } from "./mock-chord.ts";
import {
	makeTestPiConnection,
	makeTestPiHost,
	makeTestPiTheme,
	type TestPiConnection,
	type TestPiHost,
	type TestPiTheme,
} from "./mock-host.ts";
import {
	makeTestLogging,
	makeTestPiI18n,
	makeTestPiLinks,
	makeTestPiPaneVisibility,
	makeTestPiRoute,
	makeTestPiSlots,
	makeTestPiViewport,
	type TestLogging,
	type TestPiI18n,
	type TestPiLinks,
	type TestPiPaneVisibility,
	type TestPiRoute,
	type TestPiSlots,
	type TestPiViewport,
} from "./mock-services.ts";

export { HtmlLocator, HtmlScene, Scene, Story, TestQuery };
export {
	type DomainTestHarness,
	type DomainTestHarnessOptions,
	makeDomainTestHarness,
	makeDomainWebTestLayer,
} from "./domain-harness.ts";
export {
	makeTestPiChord,
	type TestMethodHandler,
	type TestPiChord,
} from "./mock-chord.ts";
export {
	makeTestPiConnection,
	makeTestPiHost,
	makeTestPiTheme,
	type TestPiConnection,
	type TestPiHost,
	type TestPiTheme,
} from "./mock-host.ts";
export {
	makeTestLogging,
	makeTestPiI18n,
	makeTestPiLinks,
	makeTestPiPaneVisibility,
	makeTestPiRoute,
	makeTestPiSlots,
	makeTestPiViewport,
	type TestLogging,
	type TestPiI18n,
	type TestPiLinks,
	type TestPiPaneVisibility,
	type TestPiRoute,
	type TestPiSlots,
	type TestPiViewport,
} from "./mock-services.ts";

export interface TestPiLayerResult {
	readonly host: TestPiHost;
	readonly chord: TestPiChord;
	readonly links: TestPiLinks;
	readonly slots: TestPiSlots;
	readonly i18n: TestPiI18n;
	readonly route: TestPiRoute<unknown>;
	readonly viewport: TestPiViewport;
	readonly paneVisibility: TestPiPaneVisibility;
	readonly connection: TestPiConnection;
	readonly theme: TestPiTheme;
	readonly logging: TestLogging;
	readonly portals: ReturnType<typeof createPortalRegistry>;
	readonly atomRegistry: AtomRegistry.AtomRegistry;
	readonly queryCache: Context.Service.Shape<typeof Query.Cache>;
	readonly layer: Layer.Layer<IslandServices>;
	readonly dispose: () => void;
}

export interface TestPiLayerOptions {
	readonly initialLanguage?: string | undefined;
	readonly initialNarrow?: boolean | undefined;
	readonly initialPaneShown?: boolean | undefined;
	readonly initialRoute?: unknown;
	readonly initialConnection?: "connecting" | "connected" | "waiting" | undefined;
	readonly initialThemeMode?: "light" | "dark" | undefined;
}

export function makeTestPiLayer(options?: TestPiLayerOptions): TestPiLayerResult {
	// TODO
}

/** Helper to avoid unused warning in consumers importing `modifyState`. */
export { modifyState };
