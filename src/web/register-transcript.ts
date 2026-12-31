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
	interfaceHeading(self, Interface, {
		title: config.title,
		icon: resolvePiIcon(config.icon),
		...(config.sortKey !== undefined ? { sortKey: config.sortKey } : {}),
		...(config.face !== undefined ? { face: config.face } : {}),
	});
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
	const { result, detail, callDetail, item, extraLayer, className, ...metadata } = config;
	const card: ToolCard = {
		...metadata,
		...(result !== undefined
			? {
					result: ({ call, inline }: { readonly call: ToolCall; readonly inline: boolean }) =>
						createElement(EffectIsland, {
							component: result as AnyMountableEffectComponent,
							props: { call, inline },
							extraLayer,
							islandKey: `tool-result:${tool}:${call.toolCall}:${inline ? "inline" : "block"}`,
							className,
						}),
				}
			: {}),
		...(detail !== undefined
			? {
					detail: ({ call }: { readonly call: ToolCall }) =>
						createElement(EffectIsland, {
							component: detail as AnyMountableEffectComponent,
							props: { call },
							extraLayer,
							islandKey: `tool-detail:${tool}:${call.toolCall}`,
							className,
						}),
				}
			: {}),
		...(callDetail !== undefined
			? {
					callDetail: ({ call }: { readonly call: NestedCall }) =>
						createElement(EffectIsland, {
							component: callDetail as AnyMountableEffectComponent,
							props: { call },
							extraLayer,
							islandKey: `tool-call-detail:${tool}:${call.toolCall}`,
							className,
						}),
				}
			: {}),
		...(item !== undefined
			? {
					item: ({ call }: { readonly call: ItemCall }) =>
						createElement(EffectIsland, {
							component: item as AnyMountableEffectComponent,
							props: { call },
							extraLayer,
							islandKey: `tool-item:${tool}:${call.name}:${call.session}`,
							className,
						}),
				}
			: {}),
	};
	toolCard(self, tool, card);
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
	const Wrapper: FunctionComponent<EntryRendererProps<D>> = (props) =>
		createElement(EffectIsland, {
			component: config.component as AnyMountableEffectComponent,
			props: {
				entry: props.entry,
				committed: props.committed,
				session: props.session,
				conversation: props.conversation,
			},
			extraLayer: config.extraLayer,
			islandKey: `entry:${entry.kind}:${props.session}:${props.conversation}:${props.committed?.id ?? "queued"}`,
			className: config.className,
		});
	entryRenderer(self, entry, Wrapper);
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
	const partEntry: SessionPart = {
		slot: "header",
		part: config.part,
		component: (props) =>
			createElement(EffectIsland, {
				component: config.component as AnyMountableEffectComponent,
				props: {
					session: props.session,
					conversation: props.conversation,
				},
				extraLayer: config.extraLayer,
				islandKey: `session-header:${config.part}:${props.session}:${props.conversation}`,
				className: config.className,
			}),
	};
	self.contribute(SessionParts, [partEntry]);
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
	const icon = resolvePiIcon(config.icon);
	const Wrapper = (props: {
		readonly session: SessionId;
		readonly conversation: string;
		readonly route: ViewRoute<V>;
	}) =>
		createElement(EffectIsland, {
			component: config.component as AnyMountableEffectComponent,
			props: {
				session: props.session,
				conversation: props.conversation,
			},
			route: props.route as ViewRoute<unknown>,
			extraLayer: config.extraLayer,
			islandKey: `session-side:${config.token.part}:${props.session}:${props.conversation}`,
			className: config.className,
		});

	const built = sidePart({
		token: config.token,
		title: config.title,
		icon,
		...(config.route !== undefined ? { route: config.route } : {}),
		...(config.placement !== undefined ? { placement: config.placement } : {}),
		...(config.opens !== undefined ? { opens: config.opens } : {}),
		...(config.tabs !== undefined ? { tabs: config.tabs } : {}),
		...(config.tabTitle !== undefined ? { tabTitle: config.tabTitle } : {}),
		...(config.keepMounted !== undefined ? { keepMounted: config.keepMounted } : {}),
		component: Wrapper as never,
	} as unknown as Parameters<typeof sidePart>[0]);
	self.contribute(SessionParts, [built]);
}
