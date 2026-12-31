// Pure `.ts` Pi Roam UI registration helpers.
// Eliminates `.tsx`, `react` imports, `icon: BoltIcon`, string slot IDs, and
// Mode A/B split in consumer plugins.

import {
	type Contract,
	type FacetSelf,
	type InputOf,
	type MessageData,
	type ViewId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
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
import type { AnyDomainThing, DomainInputOf } from "../domain/thing.ts";
import type {
	AnyMountableEffectComponent,
	ComponentEventsOf,
	ComponentPropsOf,
	EffectComponentAccepting,
	IslandExtraLayer,
} from "../platform.ts";
import { domainThingWeb } from "./domain-client.ts";
import { type PiIconName, resolvePiIcon } from "./icons.ts";
import type { MakeFormIslandProps, ThingSettingsIslandProps, ThingViewIslandProps } from "./register-extra.ts";

export type { MakeFormIslandProps, ThingSettingsIslandProps, ThingViewIslandProps } from "./register-extra.ts";

/** Generic wrapper for any Pi Roam React component extension point (`ToolCards`, `EntryRenderers`, etc.). */
export function effectComponentView<Props extends object, Comp extends AnyMountableEffectComponent>(
	component: Comp,
	options?: {
		readonly mapProps?: ((props: Props) => ComponentPropsOf<Comp>) | undefined;
		readonly islandKey?: ((props: Props) => string | undefined) | undefined;
		readonly route?: ((props: Props) => ViewRoute<unknown> | undefined) | undefined;
		readonly extraLayer?: IslandExtraLayer | undefined;
		readonly inspect?: boolean | undefined;
		readonly onEmit?: ((event: ComponentEventsOf<Comp>, props: Props) => void) | undefined;
		readonly className?: string | undefined;
	},
): FunctionComponent<Props>;
export function effectComponentView<Props extends object, IslandProps = Props, Events = unknown>(
	component: AnyMountableEffectComponent,
	options?: {
		readonly mapProps?: ((props: Props) => IslandProps) | undefined;
		readonly islandKey?: ((props: Props) => string | undefined) | undefined;
		readonly route?: ((props: Props) => ViewRoute<unknown> | undefined) | undefined;
		readonly extraLayer?: IslandExtraLayer | undefined;
		readonly inspect?: boolean | undefined;
		readonly onEmit?: ((event: Events, props: Props) => void) | undefined;
		readonly className?: string | undefined;
	},
): FunctionComponent<Props>;
export function effectComponentView<Props extends object, IslandProps = Props, Events = unknown>(
	component: AnyMountableEffectComponent,
	options?: {
		readonly mapProps?: ((props: Props) => IslandProps) | undefined;
		readonly islandKey?: ((props: Props) => string | undefined) | undefined;
		readonly route?: ((props: Props) => ViewRoute<unknown> | undefined) | undefined;
		readonly extraLayer?: IslandExtraLayer | undefined;
		readonly inspect?: boolean | undefined;
		readonly onEmit?: ((event: Events, props: Props) => void) | undefined;
		readonly className?: string | undefined;
	},
): FunctionComponent<Props> {
	// TODO
}

export interface RegisterThingViewSpec<ReadKey extends string = string> {
	readonly id: ViewId;
	readonly title: MessageData;
	readonly area?: "main" | "page" | undefined;
	readonly read?: ReadonlyArray<ReadKey> | undefined;
	readonly route?: unknown;
	readonly nests?: boolean | undefined;
	readonly keepMounted?: boolean | undefined;
	readonly component: EffectComponentAccepting<ThingViewIslandProps>;
	readonly className?: string | undefined;
}

export interface RegisterThingPageConfig<ReadKey extends string = string, TInput = unknown> {
	readonly title: MessageData;
	readonly icon: PiIconName | ComponentType;
	readonly layer?: IslandExtraLayer | undefined;
	readonly inspect?: boolean | undefined;
	readonly face?: unknown;
	readonly configuration?: boolean | undefined;
	readonly hiddenLine?: MessageData | undefined;
	readonly views?: ReadonlyArray<RegisterThingViewSpec<ReadKey>> | undefined;
	readonly settings?:
		| {
				readonly read?: ReadonlyArray<ReadKey> | undefined;
				readonly component: EffectComponentAccepting<ThingSettingsIslandProps>;
				readonly className?: string | undefined;
		  }
		| undefined;
	readonly status?:
		| {
				readonly read?: ReadonlyArray<ReadKey> | undefined;
				readonly component: EffectComponentAccepting<ThingSettingsIslandProps>;
				readonly className?: string | undefined;
		  }
		| undefined;
	readonly make?:
		| {
				readonly component: EffectComponentAccepting<MakeFormIslandProps<TInput>, MakeState<TInput>>;
				readonly className?: string | undefined;
		  }
		| undefined;
}

/**
 * Registers a Pi Roam `thingPage` using pure Effect UI components and semantic
 * icon names — zero JSX, zero React imports, and automatic Mode A -> Mode B
 * `PiChord` hydration so nested `h.queries.*` open zero duplicate WebSocket holds.
 */
export function registerThingPage<DT extends AnyDomainThing>(
	self: FacetSelf,
	target: DT,
	config: RegisterThingPageConfig<(keyof DT["views"] & string) | (string & {}), DomainInputOf<DT>>,
): void;
export function registerThingPage<K extends Parameters<typeof thingPage>[1]>(
	self: FacetSelf,
	target: K,
	config: RegisterThingPageConfig<string, InputOf<K>>,
): void;
export function registerThingPage(
	self: FacetSelf,
	target: AnyDomainThing | Parameters<typeof thingPage>[1],
	config: RegisterThingPageConfig,
): void {
	// TODO
}

/** Registers a Pi Roam `workspaceView` backed by a pure Effect UI component with automatic `props.held` hydration. */
export function registerWorkspaceView<R extends Read<typeof Workspace> = readonly []>(
	self: FacetSelf,
	config: {
		readonly id: ViewId;
		readonly title: MessageData;
		readonly icon?: PiIconName | ComponentType | undefined;
		readonly read?: R | undefined;
		readonly area?: "main" | "page" | undefined;
		readonly kinds?: ReadonlyArray<unknown> | undefined;
		readonly route?: unknown;
		readonly nests?: boolean | undefined;
		readonly keepMounted?: boolean | undefined;
		readonly component: EffectComponentAccepting<{ readonly workspace: WorkspaceId }>;
		readonly extraLayer?: IslandExtraLayer | undefined;
		readonly className?: string | undefined;
	},
): void {
	// TODO
}

/** Registers a Pi Roam `appView` backed by a pure Effect UI component. */
export function registerAppView<R extends Contract | undefined = undefined>(
	self: FacetSelf,
	config: {
		readonly id: ViewId;
		readonly title: MessageData;
		readonly icon: PiIconName | ComponentType;
		readonly route?: unknown;
		readonly settingsPiece?: unknown;
		readonly listed?: boolean | undefined;
		readonly chrome?: "app" | undefined;
		readonly extendIntoTitleBar?: true | undefined;
		readonly component: EffectComponentAccepting<{
			readonly root: AppProps<R>["root"];
			readonly path: AppProps<R>["path"];
			readonly focus: AppProps<R>["focus"];
		}>;
		readonly extraLayer?: IslandExtraLayer | undefined;
		readonly className?: string | undefined;
	},
): void {
	// TODO
}

export {
	type ModalRouteAction,
	type RegisterCommandConfig,
	type RegisterGroupViewConfig,
	type RegisterModalRouteViewConfig,
	type RegisterPersonViewConfig,
	type RegisterPiSettingEntry,
	type RegisterRequestFormConfig,
	type RegisterWorkspacePageConfig,
	type RequestFormAction,
	type RequestFormIslandProps,
	registerCommand,
	registerGroupView,
	registerModalRouteView,
	registerPersonView,
	registerPiSettings,
	registerRequestForm,
	registerWorkspacePage,
} from "./register-extra.ts";
export {
	type EntryRendererIslandProps,
	type RegisterEntryRendererConfig,
	type RegisterInterfaceHeadingConfig,
	type RegisterSessionHeaderPartConfig,
	type RegisterSessionSidePartConfig,
	type RegisterToolCardConfig,
	registerEntryRenderer,
	registerInterfaceHeading,
	registerSessionHeaderPart,
	registerSessionSidePart,
	registerToolCard,
	type SessionPartIslandProps,
} from "./register-transcript.ts";
