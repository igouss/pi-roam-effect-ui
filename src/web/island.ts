// Universal React <-> Effect UI boundary: `<EffectIsland />` and `effectView(...)`.
// Plugs directly into Pi Roam's native `thingPage`, `workspaceView`, `appView`,
// `PiSettings`, `requestForm`, `ToolCards`, etc. — pure `.ts`, zero JSX, zero
// consumer `react` imports, React 19 `<StrictMode>` safe.

import {
	BACKGROUND_CONTEXT,
	type Host,
	type PiRoamPrincipal,
	reportError,
	reportWarning,
} from "@earendil-works/pi-roam/v1";
import {
	type Command as PiCommand,
	type CommandResult,
	createPortal,
	useCommand,
	useHost,
	useLinks,
	useRegistry,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";
import * as Component from "effect/ui/Component";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import type * as Html from "effect/ui/html/Html";
import * as MessageLog from "effect/ui/MessageLog";
import * as Query from "effect/ui/Query";
import type * as Renderer from "effect/ui/Renderer";
import { formatChordError, PiHost } from "../chord/index.ts";
import {
	createElement,
	type FunctionComponent,
	Fragment,
	type ReactNode,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { EffectUiHost } from "../../plugins/effect-ui/contract.web.ts";
import {
	type HostTier,
	type HostTierServices,
	NOOP_CONTROLLABLES,
	PiConnectionAtom,
	PiLanguageAtom,
	PiThemeAtom,
} from "./host-tier.ts";
import { makePiPageService, PiPage } from "./page.ts";
import { makePortalRegistry, type PortalEntry, PortalRegistry } from "./portal.ts";

/** Services provided by `<EffectIsland />` on top of the shared `HostTier`. */
export type IslandServices = HostTierServices | PiPage | PortalRegistry;

/** Full set of services automatically available inside a mounted Effect UI island (including `BrowserHost`). */
export type IslandProvidedServices = IslandServices | Html.Host | Renderer.Renderer;

/**
 * Any HTML-mountable Effect UI component (supports `Msg = never`, `Component.provide`,
 * and `Component.Lazy`). Uses Effect UI's own `Component.Mountable.Any`.
 */
export type AnyMountableComponent = Component.Mountable.Any;

export type ComponentPropsOf<C> = C extends Component.Mountable.Members<infer P, any, any> ? P : never;
export type ComponentMsgOf<C> = C extends Component.Members<any, any, any, infer M, any, any, any, any, any>
	? M
	: never;
export type ComponentEventsOf<C> = C extends Component.Mountable.Members<any, infer E, any> ? E : never;
export type ComponentRequirementsOf<C> = C extends Component.Mountable.Members<any, any, infer R> ? R : never;

/** Services required by `Comp` that are not automatically supplied by `<EffectIsland />` or `BrowserHost`. */
export type MissingIslandServices<Comp extends AnyMountableComponent> =
	0 extends 1 & ComponentRequirementsOf<Comp>
		? never
		: Exclude<ComponentRequirementsOf<Comp>, IslandProvidedServices>;

/** Declarative ⌘K Pi Roam command bound to an Effect UI island message. */
export interface IslandCommand<A = unknown, Msg = unknown> {
	readonly command: PiCommand<A>;
	readonly message: Msg | ((args: A) => Msg);
}

/**
 * Typed extra Layer provided on top of `IslandProvidedServices` for an island.
 * Enforces that all missing component services are supplied (`in ROut`), no
 * unhandled layer failure escapes (`E = never`), and all layer dependencies are
 * satisfied by `IslandProvidedServices` (`out RIn`).
 */
export type IslandExtraLayer<ROut = never, RIn = IslandProvidedServices> = Layer.Layer<ROut, never, RIn>;

/** Layer constraint for mounting `Comp` inside `<EffectIsland />` or `effectView(...)`. */
export type IslandLayerFor<Comp extends AnyMountableComponent> = IslandExtraLayer<
	MissingIslandServices<Comp>,
	IslandProvidedServices
>;

type IslandLayerOption<Comp extends AnyMountableComponent> = [MissingIslandServices<Comp>] extends [never]
	? { readonly layer?: IslandLayerFor<Comp> | undefined }
	: { readonly layer: IslandLayerFor<Comp> };

export type EffectIslandProps<Comp extends AnyMountableComponent = AnyMountableComponent> = {
	readonly component: Comp;
	readonly props: ComponentPropsOf<Comp>;
	/** Set `false` to exclude this island from `MessageLog` and `Controllables` (e.g., DevTools UI). */
	readonly inspect?: boolean | undefined;
	/** Optional explicit `HostTier` override (used in headless tests). */
	readonly tier?: HostTier | undefined;
	readonly route?: ViewRoute<unknown> | undefined;
	readonly onEmit?: ((event: ComponentEventsOf<Comp>) => void) | undefined;
	readonly className?: string | undefined;
	readonly unavailableFallback?: ReactNode;
	/** Optional fallback rendered if `BrowserHost.mountEffect` fails (defaults to an inline error alert). */
	readonly errorFallback?: ReactNode | ((error: Error) => ReactNode) | undefined;
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous command bindings
	readonly commands?: ReadonlyArray<IslandCommand<any, ComponentMsgOf<Comp>>> | undefined;
} & IslandLayerOption<Comp>;

const isNodeEnvironment = (): boolean =>
	typeof globalThis.process !== "undefined" && typeof globalThis.process.versions?.node === "string";

// `effect@4.2.3`'s `package.json` omits `dist/ui/MessageLog.js` from `sideEffects`, so if a
// consumer web bundle only references the re-exported `MessageLog.MessageLog` and `MessageLog.noop`,
// esbuild tree-shakes `MessageLog.js` and drops its top-level `messageLog.load(Recorder.make)`,
// leaving `messageLog.recorder === undefined` and silently disabling DevTools recording!
// Touching `MessageLog.makeMemory` at module init retains `MessageLog.js` with zero mutable flags.
void MessageLog.makeMemory({ size: 1 });

type MountLifecycle =
	| { readonly _tag: "Mounting" }
	| { readonly _tag: "Scoping"; readonly scope: Scope.Closeable }
	| {
			readonly _tag: "Mounted";
			readonly scope: Scope.Closeable;
			readonly root: Renderer.Root<unknown, unknown, unknown>;
	  }
	| { readonly _tag: "Disposed" };

function IslandCommandBinder<A, Msg>({
	binding,
	send,
}: {
	readonly binding: IslandCommand<A, Msg>;
	readonly send: (msg: unknown) => void;
}) {
	useCommand(binding.command, (args: A): CommandResult => {
		const m = binding.message;
		send(typeof m === "function" ? (m as (a: A) => Msg)(args) : m);
	});
	return null;
}

const EMPTY_PORTALS: readonly PortalEntry[] = [];

/**
 * React boundary mounting an Effect UI `Html.component(...)` inside Pi Roam.
 * Always passes `{ head: false, key: reactUseId }` to `BrowserHost.mountEffect`,
 * shares the page's single `HostTier` (`Query.Cache`, `AtomRegistry`, `PiHost`),
 * and statically enforces that `props` and `layer` satisfy `Comp`.
 */
export function EffectIsland<Comp extends AnyMountableComponent>(
	islandProps: EffectIslandProps<Comp>,
): ReactNode {
	const host = useHost<PiRoamPrincipal>();
	const provider = useRegistry(EffectUiHost);
	const [resolvedTier, setResolvedTier] = useState<HostTier | undefined>(undefined);
	const [mountError, setMountError] = useState<Error | undefined>(undefined);

	useEffect(() => {
		if (islandProps.tier !== undefined) return;
		if (provider === undefined) {
			setResolvedTier(undefined);
			return;
		}
		setResolvedTier(provider.tierFor(host));
	}, [islandProps.tier, provider, host]);

	const tier = islandProps.tier ?? resolvedTier;
	const links = useLinks();
	const reactId = useId();
	const containerRef = useRef<HTMLDivElement | null>(null);
	const rootRef = useRef<Renderer.Root<unknown, unknown, unknown> | undefined>(undefined);
	const mountedPropsRef = useRef<unknown>(islandProps.props);
	const latestLinksRef = useRef(links);
	const latestRouteRef = useRef(islandProps.route);
	const latestOnEmitRef = useRef(islandProps.onEmit);

	useLayoutEffect(() => {
		latestLinksRef.current = links;
		latestRouteRef.current = islandProps.route;
		latestOnEmitRef.current = islandProps.onEmit;
	}, [links, islandProps.route, islandProps.onEmit]);

	const portalRegistry = useMemo(() => makePortalRegistry(), []);
	const portals = useSyncExternalStore(
		portalRegistry.subscribe,
		portalRegistry.snapshot,
		() => EMPTY_PORTALS,
	);

	// Mount / unmount the Effect UI root cleanly inside a child Scope (React 19 StrictMode safe).
	useEffect(() => {
		const container = containerRef.current;
		if (container === null || tier === undefined) return;

		// Mirror HostTier's live Pi Roam atoms into this bundle's local atom descriptors
		// (0-cost no-op within the same bundle; zero globalThis state across bundles).
		// Guard against host/consumer bundle skew before `igouss.effect-ui` is reloaded.
		let releaseBundleAtoms: (() => void) | undefined;
		if (typeof tier.bindBundleAtoms === "function") {
			releaseBundleAtoms = tier.bindBundleAtoms({
				language: PiLanguageAtom,
				theme: PiThemeAtom,
				connection: PiConnectionAtom,
			});
		} else {
			reportWarning(
				"igouss.effect-ui: HostTier is missing bindBundleAtoms (plugin/bundle version skew — run Apply to reload igouss.effect-ui)",
				BACKGROUND_CONTEXT,
			);
		}

		const piPage = makePiPageService(
			host,
			() => latestLinksRef.current,
			() => latestRouteRef.current,
		);

		// Construct the host-tier Layer inside THIS bundle's `effect` using only the
		// raw shared service handles from `HostTier` (zero cross-bundle Layer AST coupling).
		const tierLayer = Layer.mergeAll(
			Layer.succeed(PiHost, tier.host),
			Layer.succeed(AtomRegistry.AtomRegistry, tier.atomRegistry),
			Layer.succeed(Reactivity.Reactivity, tier.reactivity),
			Layer.succeed(Query.Cache, tier.queryCache),
			Layer.succeed(Query.Connectivity, tier.connectivity),
		);

		const baseLayer = Layer.mergeAll(
			tierLayer,
			Layer.succeed(PiPage, piPage),
			Layer.succeed(PortalRegistry, portalRegistry),
		);
		const extraLayer = islandProps.layer as Layer.Layer<never, never, IslandProvidedServices> | undefined;
		const fullLayer =
			extraLayer !== undefined
				? Layer.provideMerge(extraLayer, baseLayer)
				: baseLayer;

		const providedComponent = Component.provide(islandProps.component as never, [fullLayer as never]);
		const inspect = islandProps.inspect !== false;
		const componentName = islandProps.component.definition.name;
		const islandDebug =
			inspect && typeof tier.debugSlot.attachIsland === "function"
				? tier.debugSlot.attachIsland(reactId, componentName)
				: undefined;

		let lifecycle: MountLifecycle = { _tag: "Mounting" };
		setMountError(undefined);

		const delegateLog = inspect ? (islandDebug?.messageLog ?? tier.debugSlot.messageLog) : undefined;
		const islandMessageLog: MessageLog.MessageLog = {
			get enabled() {
				return lifecycle._tag !== "Disposed";
			},
			record: (entry) => {
				if (lifecycle._tag === "Disposed") return;
				delegateLog?.record(entry);
				if (entry._tag === "Failed" || entry._tag === "LayerFailed") {
					const squashed = Cause.squash(entry.cause);
					if (!inspect) {
						const label = entry.component.definition.name || componentName;
						reportError(`effect-ui: ${label} (${entry._tag})`, squashed, BACKGROUND_CONTEXT);
					}
					if (entry._tag === "LayerFailed" || entry.instance === 0) {
						const errObj =
							squashed instanceof Error ? squashed : new Error(formatChordError(squashed));
						setMountError(errObj);
					}
				}
			},
		};

		let mountEffect: Effect.Effect<Renderer.Root<unknown, unknown, unknown>, unknown, unknown> =
			BrowserHost.mountEffect(
				providedComponent as never,
				mountedPropsRef.current as never,
				container,
				{
					head: false,
					key: reactId,
					onEmit: (ev: unknown) => latestOnEmitRef.current?.(ev as ComponentEventsOf<Comp>),
				},
			).pipe(
				// Provide `AtomRegistry` & `Reactivity` on the outer mount fiber so root
				// components declaring `reads: { theme: PiTheme, ... }` find an already-ready
				// `AtomRegistry` above them before `Component.provide`'s child layer settles.
				Effect.provideService(AtomRegistry.AtomRegistry, tier.atomRegistry),
				Effect.provideService(Reactivity.Reactivity, tier.reactivity),
				Effect.provideService(MessageLog.MessageLog, islandMessageLog),
				Effect.provideService(
					BrowserHost.Controllables,
					inspect ? (islandDebug?.controllables ?? tier.debugSlot.controllables) : NOOP_CONTROLLABLES,
				),
			) as unknown as Effect.Effect<Renderer.Root<unknown, unknown, unknown>, unknown, unknown>;

		if (isNodeEnvironment()) {
			mountEffect = mountEffect.pipe(
				Effect.provideService(Scheduler.Scheduler, new Scheduler.MixedScheduler()),
			);
		}

		const mountFiber = Effect.runFork(
			Effect.gen(function* () {
				const scope = yield* Scope.make();
				if (lifecycle._tag === "Disposed") {
					yield* Scope.close(scope, Exit.void);
					return undefined;
				}
				lifecycle = { _tag: "Scoping", scope };
				const mounted = yield* mountEffect.pipe(Effect.provideService(Scope.Scope, scope));
				return { scope, mounted };
			}) as Effect.Effect<
				{ readonly scope: Scope.Closeable; readonly mounted: Renderer.Root<unknown, unknown, unknown> } | undefined,
				unknown,
				never
			>,
		);

		mountFiber.addObserver((exit) => {
			if (lifecycle._tag === "Disposed") return;
			if (Exit.isSuccess(exit)) {
				const res = exit.value;
				if (res === undefined) return;
				lifecycle = { _tag: "Mounted", scope: res.scope, root: res.mounted };
				rootRef.current = res.mounted;
				try {
					res.mounted.setProps(mountedPropsRef.current);
				} catch (err) {
					reportError(`effect-ui: ${componentName} setProps failed`, err, BACKGROUND_CONTEXT);
				}
				return;
			}
			if (Cause.hasInterruptsOnly(exit.cause)) return;
			const squashed = Cause.squash(exit.cause);
			const errorObj = squashed instanceof Error ? squashed : new Error(String(squashed));
			reportError(`effect-ui: ${componentName} mountEffect failed`, squashed, BACKGROUND_CONTEXT);
			setMountError(errorObj);
		});

		return () => {
			const prev = lifecycle;
			lifecycle = { _tag: "Disposed" };
			if (prev._tag === "Mounted" && rootRef.current === prev.root) {
				rootRef.current = undefined;
			}
			const teardown = Effect.gen(function* () {
				yield* Fiber.interrupt(mountFiber);
				if (prev._tag === "Scoping" || prev._tag === "Mounted") {
					yield* Scope.close(prev.scope, Exit.void);
				}
			});
			void Effect.runPromise(teardown)
				.catch((err) => {
					reportError(`effect-ui: ${componentName} unmount failed`, err, BACKGROUND_CONTEXT);
				})
				.finally(() => {
					islandDebug?.dispose();
					releaseBundleAtoms?.();
				});
		};
	}, [tier, host, islandProps.component, islandProps.layer, islandProps.inspect, portalRegistry, reactId]);

	// Forward reactive prop updates without remounting the island.
	useEffect(() => {
		mountedPropsRef.current = islandProps.props;
		try {
			rootRef.current?.setProps(islandProps.props);
		} catch (err) {
			reportError(
				`effect-ui: ${islandProps.component.definition.name} setProps failed`,
				err,
				BACKGROUND_CONTEXT,
			);
		}
	}, [islandProps.props, islandProps.component]);

	if (tier === undefined) {
		return islandProps.unavailableFallback ?? null;
	}

	const send = (msg: unknown) => {
		try {
			rootRef.current?.send(msg);
		} catch (err) {
			reportError(
				`effect-ui: ${islandProps.component.definition.name} send failed`,
				err,
				BACKGROUND_CONTEXT,
			);
		}
	};

	const renderedMountError =
		mountError !== undefined
			? typeof islandProps.errorFallback === "function"
				? islandProps.errorFallback(mountError)
				: islandProps.errorFallback !== undefined
					? islandProps.errorFallback
					: createElement(
							"div",
							{ className: "eui-notice", "data-tone": "negative", role: "alert" },
							`Failed to mount ${islandProps.component.definition.name}: ${mountError.message}`,
						)
			: null;

	return createElement(
		Fragment,
		null,
		createElement("div", {
			ref: containerRef,
			className: islandProps.className ? `eui-root ${islandProps.className}` : "eui-root",
		}),
		renderedMountError,
		islandProps.commands?.map((binding, idx) =>
			createElement(IslandCommandBinder, { key: idx, binding, send }),
		),
		portals.map((entry) =>
			createPortal(createElement(entry.component, entry.props), entry.node, entry.id),
		),
	);
}

type EffectViewBaseOptions<Comp extends AnyMountableComponent> = {
	// biome-ignore lint/suspicious/noExplicitAny: heterogeneous command bindings
	readonly commands?: ReadonlyArray<IslandCommand<any, ComponentMsgOf<Comp>>> | undefined;
	readonly inspect?: boolean | undefined;
	readonly className?: string | undefined;
	readonly errorFallback?: ReactNode | ((error: Error) => ReactNode) | undefined;
	readonly onEmit?: ((event: ComponentEventsOf<Comp>) => void) | undefined;
} & IslandLayerOption<Comp>;

/**
 * Wraps an Effect UI `Html.component(...)` as a standard React `FunctionComponent`
 * so pure `.ts` web facets plug directly into Pi Roam's native `thingPage`,
 * `workspaceView`, `workspacePage`, `appView`, `PiSettings`, `requestForm`, etc.
 *
 * Enforces both component service requirements (`layer`) and prop compatibility
 * (`FunctionComponent<ComponentPropsOf<Comp>>`, contravariant in props).
 * By default, strips non-serializable Pi Roam wrapper props (`held`, `route`)
 * before forwarding to the Effect UI component (pass `mapProps` to customize).
 */
export function effectView<Comp extends AnyMountableComponent>(
	component: Comp,
	...options: [MissingIslandServices<Comp>] extends [never]
		? [options?: EffectViewBaseOptions<Comp> & { readonly mapProps?: undefined }]
		: [options: EffectViewBaseOptions<Comp> & { readonly mapProps?: undefined }]
): FunctionComponent<ComponentPropsOf<Comp>>;
export function effectView<Comp extends AnyMountableComponent, OuterProps>(
	component: Comp,
	options: EffectViewBaseOptions<Comp> & {
		readonly mapProps: (outer: OuterProps) => ComponentPropsOf<Comp>;
	},
): FunctionComponent<OuterProps>;
export function effectView<Comp extends AnyMountableComponent, OuterProps = ComponentPropsOf<Comp>>(
	component: Comp,
	options?: {
		readonly layer?: IslandLayerFor<Comp> | undefined;
		readonly mapProps?: ((outer: OuterProps) => ComponentPropsOf<Comp>) | undefined;
		// biome-ignore lint/suspicious/noExplicitAny: heterogeneous command bindings
		readonly commands?: ReadonlyArray<IslandCommand<any, ComponentMsgOf<Comp>>> | undefined;
		readonly inspect?: boolean | undefined;
		readonly className?: string | undefined;
		readonly errorFallback?: ReactNode | ((error: Error) => ReactNode) | undefined;
		readonly onEmit?: ((event: ComponentEventsOf<Comp>) => void) | undefined;
	},
): FunctionComponent<OuterProps> {
	function EffectViewBridge(outer: OuterProps): ReactNode {
		const route = (outer as { readonly route?: ViewRoute<unknown> }).route;
		const mapped = useMemo(() => {
			if (options?.mapProps !== undefined) return options.mapProps(outer);
			const next: Record<string, unknown> = {};
			if (typeof outer === "object" && outer !== null) {
				for (const [k, v] of Object.entries(outer)) {
					if (k === "held" || k === "route") continue;
					next[k] = v;
				}
			}
			return next as ComponentPropsOf<Comp>;
		}, [outer]);

		const bridgeProps = {
			component,
			props: mapped,
			layer: options?.layer,
			inspect: options?.inspect,
			route,
			className: options?.className,
			errorFallback: options?.errorFallback,
			commands: options?.commands,
			onEmit: options?.onEmit,
		} as EffectIslandProps<AnyMountableComponent>;

		return createElement(EffectIsland, bridgeProps);
	}
	EffectViewBridge.displayName = `EffectView(${component.definition.name})`;
	return EffectViewBridge;
}
