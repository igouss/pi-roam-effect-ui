// Pure `.ts` registration helpers for Pi Roam's interface heading and
// session / transcript UI extension points:
// `interfaceHeading`, `toolCard`, `entryRenderer`, `SessionParts` header & `sidePart`.

import type { Entry, FacetSelf, JsonValue, MessageData, SessionId, ThingInterface } from "@earendil-works/pi-roam/v1";
import { interfaceHeading, type RouteShape, type SidePartToken, type ViewRoute } from "@earendil-works/pi-roam/v1/web";
import {
	type EntryRendererProps,
	entryRenderer,
	type ItemCall,
	type NestedCall,
	type SessionPart,
	SessionParts,
	type SideOpenOptions,
	type SideOpens,
	type SidePlacement,
	type SideTabs,
	sidePart,
	type ToolCall,
	type ToolCard,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, createElement, type FunctionComponent } from "react";
import { EffectIsland } from "../../plugins/effect-ui/contract.web.ts";
import type { AnyMountableEffectComponent, EffectComponentAccepting, IslandExtraLayer } from "../platform.ts";
import { type PiIconName, resolvePiIcon } from "./icons.ts";

export interface RegisterInterfaceHeadingConfig {
	readonly title: MessageData;
	readonly icon: PiIconName | ComponentType;
	readonly sortKey?: Parameters<typeof interfaceHeading>[2]["sortKey"] | undefined;
	readonly face?: Parameters<typeof interfaceHeading>[2]["face"] | undefined;
}

/** Registers a Pi Roam `interfaceHeading` using semantic icon names or React icons. */
export function registerInterfaceHeading(
	self: FacetSelf,
	Interface: ThingInterface,
	config: RegisterInterfaceHeadingConfig,
): void {
	// TODO
}

export interface RegisterToolCardConfig extends Omit<ToolCard, "result" | "detail" | "callDetail" | "item"> {
	readonly result?: EffectComponentAccepting<{ readonly call: ToolCall; readonly inline: boolean }> | undefined;
	readonly detail?: EffectComponentAccepting<{ readonly call: ToolCall }> | undefined;
	readonly callDetail?: EffectComponentAccepting<{ readonly call: NestedCall }> | undefined;
	readonly item?: EffectComponentAccepting<{ readonly call: ItemCall }> | undefined;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
}

/** Registers a Pi Roam transcript `toolCard` using pure Effect UI components for rendered slots. */
export function registerToolCard(self: FacetSelf, tool: string, config: RegisterToolCardConfig): void {
	// TODO
}

/** Serialized props passed to an Effect UI transcript `entryRenderer` island. */
export interface EntryRendererIslandProps<D extends JsonValue = JsonValue> {
	readonly entry: { readonly kind: string; readonly data: D };
	readonly committed: EntryRendererProps<D>["committed"];
	readonly session: SessionId;
	readonly conversation: EntryRendererProps<D>["conversation"];
}

export interface RegisterEntryRendererConfig<D extends JsonValue = JsonValue> {
	readonly component: EffectComponentAccepting<EntryRendererIslandProps<D>>;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
}

/** Registers a Pi Roam transcript `entryRenderer` backed by a pure Effect UI component. */
export function registerEntryRenderer<D extends JsonValue>(
	self: FacetSelf,
	entry: Entry<D>,
	config: RegisterEntryRendererConfig<D>,
): void {
	// TODO
}

/** Serialized props passed to a session header or side-pane Effect UI island. */
export interface SessionPartIslandProps {
	readonly session: SessionId;
	readonly conversation: string;
}

export interface RegisterSessionHeaderPartConfig {
	readonly part: string;
	readonly component: EffectComponentAccepting<SessionPartIslandProps>;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
}

/** Contributes a pure Effect UI header item to Pi Roam's `SessionParts` registry. */
export function registerSessionHeaderPart(self: FacetSelf, config: RegisterSessionHeaderPartConfig): void {
	// TODO
}

export interface RegisterSessionSidePartConfig<V = undefined> {
	readonly token: SidePartToken<V>;
	readonly title: MessageData;
	readonly icon: PiIconName | ComponentType;
	readonly component: EffectComponentAccepting<SessionPartIslandProps>;
	readonly route?: RouteShape<V> | undefined;
	readonly placement?: SidePlacement | undefined;
	readonly opens?: SideOpens | undefined;
	readonly tabs?: SideTabs | undefined;
	readonly tabTitle?: ((value: V) => string | undefined) | undefined;
	readonly keepMounted?: boolean | undefined;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
	readonly openOptions?: SideOpenOptions | undefined;
}

/** Contributes a pure Effect UI side-pane entry to Pi Roam's `SessionParts` registry via `sidePart`. */
export function registerSessionSidePart<V = undefined>(
	self: FacetSelf,
	config: RegisterSessionSidePartConfig<V>,
): void {
	// TODO
}
