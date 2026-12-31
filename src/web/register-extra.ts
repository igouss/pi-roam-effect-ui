// Pure `.ts` registration helpers for additional Pi Roam UI extension points:
// `workspacePage`, `personView`, `groupView`, `PiSettings`, `requestForm`,
// `command` (⌘K palette), and `modalRouteView`.

import {
	type FacetSelf,
	type GroupId,
	type KeptFrom,
	type MessageData,
	type ModalRouteId,
	type PersonId,
	type Schema as PiSchema,
	type RequestId,
	type RequestType,
	type ThingId,
	type ViewId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type Command,
	command,
	type GroupViewProps,
	groupView,
	type KeyBinding,
	type MakeProps,
	type MakeState,
	type PersonViewProps,
	PiSettings,
	personView,
	type Read,
	type RouteShape,
	requestForm,
	type ViewRoute,
	type WorkspaceViewProps,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { type ModalRouteProps, modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import type * as Schema from "effect/Schema";
import { type ComponentType, createElement, type FunctionComponent } from "react";
import { EffectIsland } from "../../plugins/effect-ui/contract.web.ts";
import type { AnyMountableEffectComponent, EffectComponentAccepting, IslandExtraLayer } from "../platform.ts";
import { toPiSchema } from "../schema.ts";
import { type PiIconName, resolvePiIcon } from "./icons.ts";

/** Serialized props passed to a Thing view or status Effect UI island. */
export interface ThingViewIslandProps {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
}

/** Serialized props passed to a Thing settings or status Effect UI island. */
export interface ThingSettingsIslandProps {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly readOnly: boolean;
	readonly kept: KeptFrom | null;
}

/** Serialized props passed to a Thing or Workspace make form Effect UI island. */
export interface MakeFormIslandProps<TInput = unknown> {
	readonly workspace: WorkspaceId;
	readonly overrides: ThingId | undefined;
	readonly prefill: Partial<TInput> | undefined;
	readonly blocked: MakeProps<TInput>["blocked"];
}

export interface RegisterWorkspacePageConfig {
	readonly title: MessageData;
	readonly icon: PiIconName | ComponentType;
	readonly fixedLine?: MessageData | undefined;
	readonly face?: unknown;
	readonly configuration?: unknown;
	readonly layer?: IslandExtraLayer | undefined;
	readonly make?:
		| {
				readonly component: EffectComponentAccepting<MakeFormIslandProps<unknown>, MakeState<unknown>>;
				readonly className?: string | undefined;
		  }
		| undefined;
	readonly views?:
		| ReadonlyArray<{
				readonly id: ViewId;
				readonly title?: MessageData | undefined;
				readonly area?: "main" | "page" | undefined;
				readonly read?: readonly string[] | undefined;
				readonly route?: unknown;
				readonly nests?: boolean | undefined;
				readonly component?: EffectComponentAccepting<{ readonly workspace: WorkspaceId }> | undefined;
				readonly className?: string | undefined;
		  }>
		| undefined;
}

/** Registers a Pi Roam `workspacePage` using pure Effect UI components and semantic icons. */
export function registerWorkspacePage(
	self: FacetSelf,
	kind: Parameters<typeof workspacePage>[1],
	config: RegisterWorkspacePageConfig,
): void {
	const icon = resolvePiIcon(config.icon);
	// biome-ignore lint/suspicious/noExplicitAny: bridges optional make/views shapes to Pi Roam workspacePage
	(workspacePage as any)(self, kind, {
		title: config.title,
		icon,
		...(config.fixedLine !== undefined ? { fixedLine: config.fixedLine } : {}),
		...(config.face !== undefined ? { face: config.face } : {}),
		...(config.configuration !== undefined ? { configuration: config.configuration } : {}),
		...(config.make !== undefined
			? {
					make: {
						component: ((props: MakeProps<unknown>) =>
							createElement(EffectIsland<Record<string, unknown>, MakeState<unknown>>, {
								component: config.make!.component as AnyMountableEffectComponent,
								props: {
									workspace: props.workspace,
									overrides: props.overrides,
									prefill: props.prefill,
									blocked: props.blocked,
								},
								extraLayer: config.layer,
								islandKey: `workspace-make:${props.workspace}`,
								onEmit: (state) => {
									props.onState(state);
								},
								className: config.make!.className,
							})) as FunctionComponent<MakeProps<unknown>>,
					},
				}
			: {}),
		...(config.views !== undefined
			? {
					views: config.views.map((view) => {
						if (view.component === undefined) {
							return { id: view.id };
						}
						const viewComponent = view.component;
						const Wrapper: FunctionComponent<WorkspaceViewProps<Read<typeof Workspace>>> = (props) =>
							createElement(EffectIsland, {
								component: viewComponent as AnyMountableEffectComponent,
								props: { workspace: props.workspace },
								hydrate: {
									contract: Workspace,
									params: { workspace: props.workspace },
									held: {
										data: props.held.data,
										can: props.held.can,
										...(props.held.plain !== undefined ? { plain: props.held.plain } : {}),
									},
								},
								extraLayer: config.layer,
								islandKey: `workspace-page:${String(view.id)}:${props.workspace}`,
								route: props.route as ViewRoute<unknown>,
								className: view.className,
							});
						return {
							id: view.id,
							...(view.title !== undefined ? { title: view.title } : {}),
							area: view.area ?? "main",
							read: view.read ?? [],
							...(view.route !== undefined ? { route: view.route } : {}),
							...(view.nests !== undefined ? { nests: view.nests } : {}),
							component: Wrapper,
						};
					}),
				}
			: {}),
	});
}

export interface RegisterPersonViewConfig {
	readonly id: ViewId;
	readonly title: MessageData;
	readonly area?: "main" | "page" | undefined;
	readonly nests?: boolean | undefined;
	readonly route?: unknown;
	readonly component: EffectComponentAccepting<{
		readonly workspace: WorkspaceId;
		readonly person: PersonId;
		readonly located: PersonViewProps<unknown>["located"];
	}>;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
}

/** Registers a Pi Roam `personView` backed by a pure Effect UI component. */
export function registerPersonView(self: FacetSelf, config: RegisterPersonViewConfig): void {
	const Wrapper: FunctionComponent<PersonViewProps<unknown>> = (props) =>
		createElement(EffectIsland, {
			component: config.component as AnyMountableEffectComponent,
			props: {
				workspace: props.workspace,
				person: props.person,
				located: props.located,
			},
			extraLayer: config.extraLayer,
			islandKey: `person:${String(config.id)}:${props.workspace}:${props.person}`,
			route: props.route as ViewRoute<unknown>,
			className: config.className,
		});
	// biome-ignore lint/suspicious/noExplicitAny: bridges optional route shape to Pi Roam personView
	(personView as any)(self, {
		id: config.id,
		title: config.title,
		...(config.area !== undefined ? { area: config.area } : {}),
		...(config.nests !== undefined ? { nests: config.nests } : {}),
		...(config.route !== undefined ? { route: config.route } : {}),
		component: Wrapper,
	});
}

export interface RegisterGroupViewConfig {
	readonly id: ViewId;
	readonly title: MessageData;
	readonly area?: "main" | "page" | undefined;
	readonly nests?: boolean | undefined;
	readonly route?: unknown;
	readonly component: EffectComponentAccepting<{
		readonly workspace: WorkspaceId;
		readonly group: GroupId;
		readonly located: GroupViewProps<unknown>["located"];
	}>;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
}

/** Registers a Pi Roam `groupView` backed by a pure Effect UI component. */
export function registerGroupView(self: FacetSelf, config: RegisterGroupViewConfig): void {
	const Wrapper: FunctionComponent<GroupViewProps<unknown>> = (props) =>
		createElement(EffectIsland, {
			component: config.component as AnyMountableEffectComponent,
			props: {
				workspace: props.workspace,
				group: props.group,
				located: props.located,
			},
			extraLayer: config.extraLayer,
			islandKey: `group:${String(config.id)}:${props.workspace}:${props.group}`,
			route: props.route as ViewRoute<unknown>,
			className: config.className,
		});
	// biome-ignore lint/suspicious/noExplicitAny: bridges optional route shape to Pi Roam groupView
	(groupView as any)(self, {
		id: config.id,
		title: config.title,
		...(config.area !== undefined ? { area: config.area } : {}),
		...(config.nests !== undefined ? { nests: config.nests } : {}),
		...(config.route !== undefined ? { route: config.route } : {}),
		component: Wrapper,
	});
}

export interface RegisterPiSettingEntry {
	readonly slot: "this-pi" | "things";
	readonly part: string;
	readonly order: number;
	readonly component: EffectComponentAccepting<Record<string, never>>;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
}

/** Contributes pure Effect UI row components to Pi Roam's `PiSettings` registry. */
export function registerPiSettings(self: FacetSelf, entries: ReadonlyArray<RegisterPiSettingEntry>): void {
	self.contribute(
		PiSettings,
		entries.map((entry) => ({
			slot: entry.slot,
			part: entry.part,
			order: entry.order,
			component: function PiSettingEffectWrapper() {
				return createElement(EffectIsland, {
					component: entry.component as AnyMountableEffectComponent,
					props: {},
					extraLayer: entry.extraLayer,
					islandKey: `pi-setting:${entry.slot}:${entry.part}`,
					className: entry.className,
				});
			},
		})),
	);
}

/** Tagged action emitted by an Effect UI component registered via `registerRequestForm`. */
export type RequestFormAction<A = unknown> =
	| { readonly _tag: "SetDraft"; readonly value: A }
	| { readonly _tag: "Answer"; readonly value: A }
	| { readonly _tag: "Decline"; readonly why?: string | undefined }
	| { readonly _tag: "OpenSheet" };

/** Serialized props passed to a Request form Effect UI island. */
export interface RequestFormIslandProps<I = unknown, A = unknown> {
	readonly request: RequestId;
	readonly workspace: WorkspaceId;
	readonly place: string;
	readonly session?: string | undefined;
	readonly input: I;
	readonly why: string;
	readonly asker: string;
	readonly mine: A | null | undefined;
	readonly progress: { readonly answered: number; readonly declined: number; readonly of: number };
	readonly compact: boolean;
	readonly status: string;
	readonly canAnswer: boolean;
	readonly pending: boolean;
	readonly failed: boolean;
	readonly refreshing: boolean;
	readonly draft: A | undefined;
}

export interface RegisterRequestFormConfig<I = unknown, A = unknown> {
	readonly component?: EffectComponentAccepting<RequestFormIslandProps<I, A>, RequestFormAction<A>> | undefined;
	readonly icon?: PiIconName | ComponentType | undefined;
	readonly title?: MessageData | undefined;
	readonly keepDraft?: boolean | undefined;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
}

/**
 * Registers a Pi Roam `requestForm` backed by a pure Effect UI component.
 * Serializable request fields are typed from `RequestType<I, A>`; user actions
 * emit typed `RequestFormAction<A>` events routed to `setDraft`, `answer`,
 * `decline`, and `openSheet`.
 */
export function registerRequestForm<I, A>(
	self: FacetSelf,
	requestType: RequestType<I, A>,
	config: RegisterRequestFormConfig<I, A>,
): void {
	const icon = config.icon !== undefined ? resolvePiIcon(config.icon) : undefined;
	const options = {
		...(icon !== undefined ? { icon } : {}),
		...(config.title !== undefined ? { title: config.title } : {}),
		...(config.keepDraft !== undefined ? { keepDraft: config.keepDraft } : {}),
	};
	if (config.component === undefined) {
		requestForm(self, requestType, undefined, options);
		return;
	}
	const formComponent = config.component;
	const Wrapper = (props: {
		readonly request: RequestId;
		readonly workspace: WorkspaceId;
		readonly place: string;
		readonly session?: string | undefined;
		readonly openSheet: () => void;
		readonly input: I;
		readonly why: string;
		readonly asker: string;
		readonly mine: A | null | undefined;
		readonly progress: { readonly answered: number; readonly declined: number; readonly of: number };
		readonly compact: boolean;
		readonly status: string;
		readonly canAnswer: boolean;
		readonly pending: boolean;
		readonly failed: boolean;
		readonly refreshing: boolean;
		readonly draft: A | undefined;
		readonly setDraft: (value: A) => void;
		readonly answer: (value: A) => Promise<void>;
		readonly decline: (why?: string) => Promise<void>;
	}) =>
		createElement(EffectIsland<Record<string, unknown>, RequestFormAction<A>>, {
			component: formComponent as AnyMountableEffectComponent,
			props: {
				request: props.request,
				workspace: props.workspace,
				place: props.place,
				session: props.session,
				input: props.input,
				why: props.why,
				asker: props.asker,
				mine: props.mine,
				progress: props.progress,
				compact: props.compact,
				status: props.status,
				canAnswer: props.canAnswer,
				pending: props.pending,
				failed: props.failed,
				refreshing: props.refreshing,
				draft: props.draft,
			},
			extraLayer: config.extraLayer,
			islandKey: `request:${props.request}:${props.compact ? "compact" : "full"}`,
			onEmit: (action) => {
				switch (action._tag) {
					case "SetDraft":
						props.setDraft(action.value);
						return;
					case "Answer":
						void props.answer(action.value);
						return;
					case "Decline":
						void props.decline(action.why);
						return;
					case "OpenSheet":
						props.openSheet();
						return;
				}
			},
			className: config.className,
		});
	// biome-ignore lint/suspicious/noExplicitAny: bridges Effect UI wrapper to typed requestForm overloads
	(requestForm as any)(self, requestType, Wrapper, options);
}

// ---------------------------------------------------------------------------
// ⌘K Command Palette & Modal Route registrations
// ---------------------------------------------------------------------------

export interface RegisterCommandConfig<A = undefined> {
	readonly id: string;
	readonly title: MessageData;
	readonly searchTerms?: readonly MessageData[] | undefined;
	readonly priority?: number | undefined;
	readonly forQuery?:
		| { readonly title: (query: string) => MessageData; readonly placeholder: MessageData }
		| undefined;
	readonly icon?: PiIconName | ComponentType | undefined;
	readonly keys?: readonly KeyBinding[] | undefined;
	readonly repeats?: true | undefined;
	/** Optional Effect `Schema` compiled automatically to Chord JSON Schema. */
	readonly argsSchema?: Schema.Codec<A, unknown> | undefined;
	/** Optional raw Pi Roam / Chord schema (used when `argsSchema` is omitted). */
	readonly args?: PiSchema<A> | undefined;
}

/**
 * Declares a Pi Roam ⌘K / keybinding `Command<A>` with semantic icon names
 * and optional `effect/Schema` -> Chord JSON Schema compilation.
 */
export function registerCommand<A = undefined>(self: FacetSelf, config: RegisterCommandConfig<A>): Command<A> {
	const icon = config.icon !== undefined ? resolvePiIcon(config.icon) : undefined;
	const compiledArgs =
		config.argsSchema !== undefined ? (toPiSchema(config.argsSchema) as unknown as PiSchema<A>) : config.args;
	const built = {
		id: config.id,
		title: config.title,
		...(config.searchTerms !== undefined ? { searchTerms: config.searchTerms } : {}),
		...(config.priority !== undefined ? { priority: config.priority } : {}),
		...(config.forQuery !== undefined ? { forQuery: config.forQuery } : {}),
		...(icon !== undefined ? { icon } : {}),
		...(config.keys !== undefined ? { keys: config.keys } : {}),
		...(config.repeats !== undefined ? { repeats: config.repeats } : {}),
		...(compiledArgs !== undefined ? { args: compiledArgs } : {}),
	} as unknown as Command<A>;
	command(self, built);
	return built;
}

/** Tagged action emitted by an Effect UI component registered via `registerModalRouteView`. */
export type ModalRouteAction = { readonly _tag: "Close" };

export interface RegisterModalRouteViewConfig<R = undefined> {
	readonly id: ModalRouteId;
	readonly route?: RouteShape<R> | undefined;
	readonly component: EffectComponentAccepting<Record<string, never>, ModalRouteAction>;
	readonly extraLayer?: IslandExtraLayer | undefined;
	readonly className?: string | undefined;
}

/**
 * Registers a Pi Roam `modalRouteView` backed by a pure Effect UI component.
 * Forwards `props.route` into `PiRoute` and maps `{ _tag: "Close" }` events
 * directly to `props.close()`.
 */
export function registerModalRouteView<R = undefined>(self: FacetSelf, config: RegisterModalRouteViewConfig<R>): void {
	const Wrapper: FunctionComponent<ModalRouteProps<R>> = (props) =>
		createElement(EffectIsland<Record<string, never>, ModalRouteAction>, {
			component: config.component as AnyMountableEffectComponent,
			props: {},
			extraLayer: config.extraLayer,
			islandKey: `modal:${String(config.id)}`,
			route: props.route as ViewRoute<unknown>,
			onEmit: (action) => {
				if (action._tag === "Close") {
					props.close();
				}
			},
			className: config.className,
		});
	// biome-ignore lint/suspicious/noExplicitAny: bridges optional route shape to Pi Roam modalRouteView
	(modalRouteView as any)(self, {
		id: config.id,
		...(config.route !== undefined ? { route: config.route } : {}),
		component: Wrapper,
	});
}
