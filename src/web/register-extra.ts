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
	// TODO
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
	// TODO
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
	// TODO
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
	// TODO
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
	// TODO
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
	// TODO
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
	// TODO
}
