// Pure `.ts` Pi Roam UI registration helpers.
// Eliminates `.tsx`, `react` imports, `icon: BoltIcon`, string slot IDs, and
// Mode A/B split in consumer plugins.

import { type Contract, type FacetSelf, type MessageData, type ViewId, Workspace } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	appView,
	type MakeProps,
	type MakeState,
	type Read,
	type ThingSettingsProps,
	type ThingViewProps,
	thingPage,
	type ViewRoute,
	type WorkspaceViewProps,
	workspaceView,
} from "@earendil-works/pi-roam/v1/web";
import * as Layer from "effect/Layer";
import { type ComponentType, createElement, type FunctionComponent } from "react";
import { EffectIsland, type EffectIslandHydration } from "../../plugins/effect-ui/contract.web.ts";
import type { AnyDomainThing } from "../domain/thing.ts";
import type { AnyMountableEffectComponent, IslandExtraLayer } from "../platform.ts";
import { domainThingWeb } from "./domain-client.ts";
import { type PiIconName, resolvePiIcon } from "./icons.ts";

function isDomainThing(target: unknown): target is AnyDomainThing {
	return (
		typeof target === "object" &&
		target !== null &&
		"kind" in target &&
		"contract" in target &&
		"views" in target &&
		"commands" in target
	);
}

function buildHydration(
	contract: Contract,
	params: Record<string, unknown>,
	held: unknown,
): EffectIslandHydration | undefined {
	if (typeof held !== "object" || held === null) return undefined;
	const h = held as {
		readonly data?: Readonly<Record<string, unknown>>;
		readonly can?: Readonly<Record<string, unknown>>;
		readonly plain?: Readonly<Record<string, unknown>>;
	};
	return {
		contract,
		params,
		held: {
			data: h.data ?? {},
			can: h.can ?? {},
			...(h.plain !== undefined ? { plain: h.plain } : {}),
		},
	};
}

/** Generic wrapper for any Pi Roam React component extension point (`ToolCards`, `EntryRenderers`, etc.). */
export function effectComponentView<Props extends object, IslandProps = Props, Events = unknown>(
	component: AnyMountableEffectComponent,
	options?: {
		readonly mapProps?: ((props: Props) => IslandProps) | undefined;
		readonly islandKey?: ((props: Props) => string | undefined) | undefined;
		readonly route?: ((props: Props) => ViewRoute<unknown> | undefined) | undefined;
		readonly extraLayer?: IslandExtraLayer | undefined;
		readonly onEmit?: ((event: Events, props: Props) => void) | undefined;
		readonly className?: string | undefined;
	},
): FunctionComponent<Props> {
	return function EffectComponentViewWrapper(props: Props) {
		const mapped = (options?.mapProps !== undefined ? options.mapProps(props) : props) as unknown as IslandProps;
		return createElement(EffectIsland<IslandProps, Events>, {
			component,
			props: mapped,
			islandKey: options?.islandKey?.(props),
			route: options?.route?.(props),
			extraLayer: options?.extraLayer,
			onEmit: options?.onEmit !== undefined ? (event) => options.onEmit?.(event, props) : undefined,
			className: options?.className,
		});
	};
}

export interface RegisterThingViewSpec {
	readonly id: ViewId;
	readonly title: MessageData;
	readonly area?: "main" | "side" | undefined;
	readonly read?: readonly string[] | undefined;
	readonly component: AnyMountableEffectComponent;
	readonly className?: string | undefined;
}

export interface RegisterThingPageConfig {
	readonly title: MessageData;
	readonly icon: PiIconName | ComponentType;
	readonly layer?: IslandExtraLayer | undefined;
	readonly face?: unknown;
	readonly configuration?: boolean | undefined;
	readonly hiddenLine?: MessageData | undefined;
	readonly views?: ReadonlyArray<RegisterThingViewSpec> | undefined;
	readonly settings?:
		| {
				readonly read?: readonly string[] | undefined;
				readonly component: AnyMountableEffectComponent;
				readonly className?: string | undefined;
		  }
		| undefined;
	readonly status?:
		| {
				readonly read?: readonly string[] | undefined;
				readonly component: AnyMountableEffectComponent;
				readonly className?: string | undefined;
		  }
		| undefined;
	readonly make?:
		| {
				readonly component: AnyMountableEffectComponent;
				readonly className?: string | undefined;
		  }
		| undefined;
}

/**
 * Registers a Pi Roam `thingPage` using pure Effect UI components and semantic
 * icon names — zero JSX, zero React imports, and automatic Mode A -> Mode B
 * `PiChord` hydration so nested `h.queries.*` open zero duplicate WebSocket holds.
 */
export function registerThingPage(
	self: FacetSelf,
	target: AnyDomainThing | Parameters<typeof thingPage>[1],
	config: RegisterThingPageConfig,
): void {
	const kind = isDomainThing(target) ? target.kind : target;
	const contract = isDomainThing(target) ? target.contract : (target as { readonly contract: Contract }).contract;
	const defaultRead = isDomainThing(target) ? Object.keys(target.views) : [];
	const icon = resolvePiIcon(config.icon);
	const autoDomainLayer = isDomainThing(target) ? domainThingWeb(target).layer : undefined;
	const extraLayer: IslandExtraLayer | undefined =
		autoDomainLayer !== undefined && config.layer !== undefined
			? Layer.merge(autoDomainLayer, config.layer)
			: (config.layer ?? autoDomainLayer);

	const wrapThingView = (
		component: AnyMountableEffectComponent,
		keyPrefix: string,
		className?: string,
	): FunctionComponent<ThingViewProps<typeof kind, Read<Contract>>> =>
		function ThingViewWrapper(props) {
			return createElement(EffectIsland, {
				component,
				props: {
					workspace: props.workspace,
					thing: props.thing,
				},
				hydrate: buildHydration(contract, { workspace: props.workspace, thing: props.thing }, props.held),
				extraLayer,
				islandKey: `${keyPrefix}:${props.workspace}:${props.thing}`,
				route: props.route as ViewRoute<unknown>,
				className,
			});
		};

	const wrapSettingsView = (
		component: AnyMountableEffectComponent,
		keyPrefix: string,
		includeReadOnly: boolean,
		className?: string,
	): FunctionComponent<ThingSettingsProps<typeof kind, Read<Contract>>> =>
		function ThingSettingsWrapper(props) {
			return createElement(EffectIsland, {
				component,
				props: includeReadOnly
					? {
							workspace: props.workspace,
							thing: props.thing,
							readOnly: props.readOnly,
							kept: props.kept,
						}
					: {
							workspace: props.workspace,
							thing: props.thing,
						},
				hydrate: buildHydration(contract, { workspace: props.workspace, thing: props.thing }, props.held),
				extraLayer,
				islandKey: `${keyPrefix}:${props.workspace}:${props.thing}`,
				route: props.route as ViewRoute<unknown>,
				className,
			});
		};

	const wrapMakeForm = (
		component: AnyMountableEffectComponent,
		className?: string,
	): FunctionComponent<MakeProps<unknown>> =>
		function ThingMakeWrapper(props) {
			return createElement(EffectIsland<Record<string, unknown>, MakeState<unknown>>, {
				component,
				props: {
					workspace: props.workspace,
					overrides: props.overrides,
					prefill: props.prefill,
					blocked: props.blocked,
				},
				extraLayer,
				islandKey: `make:${props.workspace}`,
				onEmit: (state) => {
					props.onState(state);
				},
				className,
			});
		};

	// biome-ignore lint/suspicious/noExplicitAny: bridges dynamic DomainThing and typed thingPage overloads
	(thingPage as any)(self, kind, {
		title: config.title,
		icon,
		...(config.face !== undefined ? { face: config.face } : {}),
		...(config.configuration !== undefined ? { configuration: config.configuration } : {}),
		...(config.hiddenLine !== undefined ? { hiddenLine: config.hiddenLine } : {}),
		...(config.views !== undefined
			? {
					views: config.views.map((view) => ({
						id: view.id,
						title: view.title,
						area: view.area ?? "main",
						read: view.read ?? defaultRead,
						component: wrapThingView(view.component, String(view.id), view.className),
					})),
				}
			: {}),
		...(config.settings !== undefined
			? {
					settings: {
						read: config.settings.read ?? defaultRead,
						component: wrapSettingsView(config.settings.component, "settings", true, config.settings.className),
					},
				}
			: {}),
		...(config.status !== undefined
			? {
					status: {
						read: config.status.read ?? defaultRead,
						component: wrapSettingsView(config.status.component, "status", false, config.status.className),
					},
				}
			: {}),
		...(config.make !== undefined
			? {
					make: {
						component: wrapMakeForm(config.make.component, config.make.className),
					},
				}
			: {}),
	});
}

/** Registers a Pi Roam `workspaceView` backed by a pure Effect UI component with automatic `props.held` hydration. */
export function registerWorkspaceView<R extends Read<typeof Workspace> = readonly []>(
	self: FacetSelf,
	config: {
		readonly id: ViewId;
		readonly title: MessageData;
		readonly icon: PiIconName | ComponentType;
		readonly read?: R | undefined;
		readonly area?: "main" | "side" | undefined;
		readonly kinds?: ReadonlyArray<unknown> | undefined;
		readonly nests?: boolean | undefined;
		readonly keepMounted?: boolean | undefined;
		readonly component: AnyMountableEffectComponent;
		readonly extraLayer?: IslandExtraLayer | undefined;
		readonly className?: string | undefined;
	},
): void {
	const Wrapper: FunctionComponent<WorkspaceViewProps<R>> = (props) =>
		createElement(EffectIsland, {
			component: config.component,
			props: { workspace: props.workspace },
			hydrate: buildHydration(Workspace, { workspace: props.workspace }, props.held),
			extraLayer: config.extraLayer,
			islandKey: `workspace:${String(config.id)}:${props.workspace}`,
			route: props.route as ViewRoute<unknown>,
			className: config.className,
		});
	// biome-ignore lint/suspicious/noExplicitAny: bridges optional read tuples to Pi Roam workspaceView
	(workspaceView as any)(self, {
		id: config.id,
		title: config.title,
		icon: resolvePiIcon(config.icon),
		read: config.read ?? [],
		...(config.area !== undefined ? { area: config.area } : {}),
		...(config.kinds !== undefined ? { kinds: config.kinds } : {}),
		...(config.nests !== undefined ? { nests: config.nests } : {}),
		...(config.keepMounted !== undefined ? { keepMounted: config.keepMounted } : {}),
		component: Wrapper,
	});
}

/** Registers a Pi Roam `appView` backed by a pure Effect UI component. */
export function registerAppView<R extends Contract | undefined = undefined>(
	self: FacetSelf,
	config: {
		readonly id: ViewId;
		readonly title: MessageData;
		readonly icon: PiIconName | ComponentType;
		readonly component: AnyMountableEffectComponent;
		readonly extraLayer?: IslandExtraLayer | undefined;
		readonly className?: string | undefined;
	},
): void {
	const Wrapper: FunctionComponent<AppProps<R>> = (props) =>
		createElement(EffectIsland, {
			component: config.component,
			props: {
				root: props.root,
				path: props.path,
				focus: props.focus,
			},
			extraLayer: config.extraLayer,
			islandKey: `app:${String(config.id)}:${props.path.join("/")}`,
			route: props.route as ViewRoute<unknown>,
			className: config.className,
		});
	// biome-ignore lint/suspicious/noExplicitAny: bridges generic AppProps to Pi Roam appView
	(appView as any)(self, {
		id: config.id,
		title: config.title,
		icon: resolvePiIcon(config.icon),
		component: Wrapper,
	});
}
