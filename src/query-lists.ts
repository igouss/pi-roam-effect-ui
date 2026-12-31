// Chord followed-list, paged-list (`listOf(Row)` + 0-arg `more(ctx)`),
// `Query.InfiniteService` cursor/offset RPC bridge, and extra Pi Roam
// standard list queries & `MyMarks` command.

import {
	AgentPickRow,
	AgentsPicker,
	AllPeople,
	ArchivedList,
	ArchivedRow,
	type Context as ChordContext,
	type ConfigLayer,
	type Contract,
	FilePolicy,
	FilePolicyRow,
	invalid,
	type KindName,
	MyMarks,
	type ParamsOf,
	PickerList,
	PickerRow,
	PiPersonRow,
	type Reference,
	RequestInbox,
	RequestInboxPage,
	RolePlaceRow,
	RolePlaces,
	SelectionList,
	ShareList,
	ShareRow,
	type ThingId,
	type TickName,
	type WithTicks,
} from "@earendil-works/pi-roam/v1";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import type * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { type ChordStateKeyOf, PiChord } from "./chord.ts";
import { defineChordCommand } from "./command.ts";
import { type ChordCommandError, ChordCommandErrorSchema } from "./errors.ts";
import { defineChordHoldQuery, SelectionListQuery } from "./query.ts";
import {
	fromPiSchema,
	PiThingIdSchema as ThingIdSchema,
	PiThingOrWorkspaceIdSchema as ThingOrWorkspaceIdSchema,
	PiWorkspaceIdSchema as WorkspaceIdSchema,
} from "./schema.ts";

// ---------------------------------------------------------------------------
// 1. Paged list bridge (`listOf(Row)` + 0-arg `NullSchema` `more(ctx)`)
// ---------------------------------------------------------------------------

export interface DefineChordPagedListOptions<
	Name extends string,
	C extends Contract,
	RowSchema extends Query.Service.NoServices,
	Args extends Query.Service.NoServices | { readonly [x: string]: Query.Service.NoServices } = Record<never, never>,
	ListMember extends string = "list",
	TTicks extends ReadonlyArray<string> | undefined = undefined,
	MoreTick extends TickName<C> | undefined = undefined,
> {
	readonly name: Name;
	readonly contract: C;
	readonly args?: Args | undefined;
	readonly params: (args: Query.Service.ArgsSchema<Args>["Type"]) => ParamsOf<C>;
	readonly listMember?: (ListMember & ChordStateKeyOf<C>) | undefined;
	readonly moreMethod?: string | undefined;
	readonly rowSchema: RowSchema;
	readonly tickNames?: TTicks | undefined;
	readonly moreTick?: MoreTick | undefined;
	readonly linger?: boolean | undefined;
	readonly idleTimeToLive?: Duration.Input | undefined;
	readonly tags?: ReadonlyArray<Query.Tag> | undefined;
}

/**
 * Bridges a stateful Chord paged list contract (`listOf(Row)` + 0-arg `more(ctx)`)
 * into a `{ Query, LoadMore, layer }` bundle. Calls `ref[moreMethod](ctx)` with
 * 1 argument matching Chord's `takesNoArgs` (`NullSchema`) wire contract.
 */
export function defineChordPagedList<
	const Name extends string,
	C extends Contract,
	RowSchema extends Query.Service.NoServices,
	const Args extends Query.Service.NoServices | { readonly [x: string]: Query.Service.NoServices } = Record<
		never,
		never
	>,
	const ListMember extends string = "list",
	const TTicks extends ReadonlyArray<string> | undefined = undefined,
	MoreTick extends TickName<C> | undefined = undefined,
>(options: DefineChordPagedListOptions<Name, C, RowSchema, Args, ListMember, TTicks, MoreTick>) {
	// TODO
}

// ---------------------------------------------------------------------------
// 2. Cursor/offset `Query.InfiniteService` bridge over Chord RPCs
// ---------------------------------------------------------------------------

export interface DefineChordInfiniteQueryOptions<
	Name extends string,
	C extends Contract,
	Args extends Query.Service.NoServices | { readonly [x: string]: Query.Service.NoServices },
	PageSchema extends Query.Service.NoServices,
	Item,
	CursorSchema extends Query.Service.NoServices,
	TTick extends TickName<C> | undefined = undefined,
> {
	readonly name: Name;
	readonly contract: C;
	readonly args?: Args | undefined;
	readonly params: (args: Query.Service.ArgsSchema<Args>["Type"]) => ParamsOf<C>;
	readonly pageSchema: PageSchema;
	readonly cursorSchema: CursorSchema;
	readonly items: (page: PageSchema["Type"]) => ReadonlyArray<Item>;
	readonly key: (item: NoInfer<Item>) => string;
	readonly next: (
		lastPage: PageSchema["Type"],
		allPages: readonly [PageSchema["Type"], ...Array<PageSchema["Type"]>],
	) => Option.Option<CursorSchema["Type"]>;
	readonly staleTime: Query.StaleTime<
		Query.Service.ArgsSchema<Args>["Type"],
		ReadonlyArray<PageSchema["Type"]>,
		ChordCommandError
	>;
	readonly idleTimeToLive?: Duration.Input | undefined;
	readonly tick?: TTick | undefined;
	readonly linger?: boolean | undefined;
	readonly tags?: ReadonlyArray<Query.Tag> | undefined;
	readonly reactivityKeys?: ((args: Query.Service.ArgsSchema<Args>["Type"]) => Reactivity.KeysInput) | undefined;
	readonly run: (
		ref: TTick extends TickName<C> ? WithTicks<C, [TTick]> : Reference<C>,
		args: Query.Service.ArgsSchema<Args>["Type"],
		cursor: Option.Option<CursorSchema["Type"]>,
		context: ChordContext,
	) => Promise<PageSchema["Type"]>;
}

/**
 * Defines an Effect UI `Query.InfiniteService` backed by a cursor or offset
 * Chord RPC method (`$.loadMore`, `$.reset`, `Query.items`).
 */
export function defineChordInfiniteQuery<
	const Name extends string,
	C extends Contract,
	PageSchema extends Query.Service.NoServices,
	Item,
	CursorSchema extends Query.Service.NoServices,
	const Args extends Query.Service.NoServices | { readonly [x: string]: Query.Service.NoServices } = Record<
		never,
		never
	>,
	TTick extends TickName<C> | undefined = undefined,
>(options: DefineChordInfiniteQueryOptions<Name, C, Args, PageSchema, Item, CursorSchema, TTick>) {
	// TODO
}

// ---------------------------------------------------------------------------
// 3. Additional standard Pi Roam list queries, paged commands, & `MyMarks`
// ---------------------------------------------------------------------------

/** Loads the next page of a `SelectionList` hold via Chord's 0-arg `more(ctx)`. */
export const LoadMoreSelectionList = defineChordCommand({
	name: "pi.things/SelectionList/LoadMore",
	contract: SelectionList,
	args: {
		screen: Schema.String,
		selection: Schema.String,
		workspace: WorkspaceIdSchema,
	},
	params: ({ screen, selection, workspace }) => ({ screen, selection, workspace }),
	mode: "queue",
	run: async (ref, _args, ctx) => {
		await ref.more(ctx);
	},
});

/** Paged `ArchivedList` (`Query` + `LoadMore`). */
export const ArchivedListPaged = defineChordPagedList({
	name: "pi.things/ArchivedList",
	contract: ArchivedList,
	args: {
		workspace: WorkspaceIdSchema,
		screen: Schema.String,
	},
	params: ({ workspace, screen }) => ({ workspace, screen }),
	rowSchema: fromPiSchema(ArchivedRow, { identifier: "ArchivedRow" }),
});
export const ArchivedListQuery = ArchivedListPaged.Query;
export const LoadMoreArchivedList = ArchivedListPaged.LoadMore;

/** Paged `AgentsPicker` (`Query` + `LoadMore` + `SearchAgentsPicker`). */
export const AgentsPickerPaged = defineChordPagedList({
	name: "pi.things/AgentsPicker",
	contract: AgentsPicker,
	args: {
		workspace: WorkspaceIdSchema,
		screen: Schema.String,
		parent: WorkspaceIdSchema,
	},
	params: ({ workspace, screen, parent }) => ({ workspace, screen, parent }),
	rowSchema: fromPiSchema(AgentPickRow, { identifier: "AgentPickRow" }),
});
export const AgentsPickerQuery = AgentsPickerPaged.Query;
export const LoadMoreAgentsPicker = AgentsPickerPaged.LoadMore;

/** Updates the search query of a live `AgentsPicker` window. */
export const SearchAgentsPicker = defineChordCommand({
	name: "pi.things/AgentsPicker/Search",
	contract: AgentsPicker,
	args: {
		workspace: WorkspaceIdSchema,
		screen: Schema.String,
		parent: WorkspaceIdSchema,
		query: Schema.String,
	},
	params: ({ workspace, screen, parent }) => ({ workspace, screen, parent }),
	mode: "switch",
	run: async (ref, { query }, ctx) => {
		await ref.search({ query }, ctx);
	},
});

/** Parties with a role at `workspace` (and optional `thing`). */
export const ShareListQuery = defineChordHoldQuery({
	name: "pi.things/ShareList",
	contract: ShareList,
	args: {
		workspace: WorkspaceIdSchema,
		thing: ThingIdSchema,
	},
	params: ({ workspace, thing }) => ({ workspace, thing }),
	read: ["list"],
	dataSchema: Schema.Struct({
		list: ListEnvelope(fromPiSchema(ShareRow, { identifier: "ShareRow" })),
	}),
});

/** Workspaces at or below `under` where the caller holds a role. */
export const RolePlacesQuery = defineChordHoldQuery({
	name: "pi.things/RolePlaces",
	contract: RolePlaces,
	args: {
		under: WorkspaceIdSchema,
		kind: Schema.String,
		containers: Schema.Boolean,
		makes: Schema.String,
		activity: Schema.Boolean,
	},
	params: ({ under, kind, containers, makes, activity }) => ({ under, kind, containers, makes, activity }),
	read: ["list"],
	dataSchema: Schema.Struct({
		list: ListEnvelope(fromPiSchema(RolePlaceRow, { identifier: "RolePlaceRow" })),
	}),
});

/** Picker of persons and groups in `workspace`. */
export const PickerListQuery = defineChordHoldQuery({
	name: "pi.things/PickerList",
	contract: PickerList,
	args: {
		workspace: WorkspaceIdSchema,
		purpose: Schema.Literals(["inviteGroup", "people"]),
	},
	params: ({ workspace, purpose }) => ({ workspace, purpose }),
	read: ["list"],
	dataSchema: Schema.Struct({
		list: ListEnvelope(fromPiSchema(PickerRow, { identifier: "PickerRow" })),
	}),
});

/** All people in the Pi (owners). */
export const AllPeopleQuery = defineChordHoldQuery({
	name: "pi.things/AllPeople",
	contract: AllPeople,
	args: {},
	params: () => ({}),
	read: ["list"],
	dataSchema: Schema.Struct({
		list: ListEnvelope(fromPiSchema(PiPersonRow, { identifier: "PiPersonRow" })),
	}),
});

/** Sets one of the caller's personal marks via `MyMarks.set`. */
export const SetMyMarkCommand = defineChordCommand({
	name: "pi.things/MyMarks/Set",
	contract: MyMarks,
	args: {
		workspace: WorkspaceIdSchema,
		row: ThingOrWorkspaceIdSchema,
		mark: Schema.String,
		value: Schema.Unknown,
	},
	params: () => ({}),
	mode: "queue",
	run: async (ref, { workspace, row, mark, value }, ctx) => {
		await ref.set({ workspace, row, mark, value }, ctx);
	},
});

/** Paged `SelectionList` bundle (`Query` + 0-arg `LoadMore`). */
export const SelectionListPaged = {
	Query: SelectionListQuery,
	LoadMore: LoadMoreSelectionList,
	layer: Layer.merge(SelectionListQuery.layer, LoadMoreSelectionList.layer),
};

// ---------------------------------------------------------------------------
// 4. `FilePolicy` (locked fields) & `RequestInbox` (revision + infinite page)
// ---------------------------------------------------------------------------

const FilePolicyRowSchema = fromPiSchema(FilePolicyRow, { identifier: "FilePolicyRow" });

/** Live rows of Pi Roam's `FilePolicy` lock/value declarations. */
export const FilePolicyQuery = defineChordHoldQuery({
	name: "pi.things/FilePolicy",
	contract: FilePolicy,
	args: {},
	params: () => ({}),
	read: ["kinds"],
	dataSchema: Schema.Struct({
		kinds: Schema.Array(FilePolicyRowSchema),
	}),
});

/** Pure Effect-friendly equivalent of Pi Roam's `useLockedFields(kind, thing)`. */
export function lockedFieldsForThing(
	rows: ReadonlyArray<FilePolicyRow>,
	kind: KindName,
	thing: ThingId,
): { readonly by: ConfigLayer; readonly fields: ReadonlySet<string> } | null {
	// TODO
}

/** Live revision token of the caller's Pi Roam `RequestInbox`. */
export const RequestInboxRevisionQuery = defineChordHoldQuery({
	name: "pi.things/RequestInbox/Revision",
	contract: RequestInbox,
	args: {},
	params: () => ({}),
	read: ["revision"],
	dataSchema: Schema.Struct({
		revision: Schema.String,
	}),
});

const RequestInboxPageSchema = fromPiSchema(RequestInboxPage, { identifier: "RequestInboxPage" });
type RequestInboxRowType = (typeof RequestInboxPageSchema.Type)["rows"][number];

/** Cursor-paginated `Query.InfiniteService` over Pi Roam's `RequestInbox.page`. */
export const RequestInboxInfiniteQuery = defineChordInfiniteQuery({
	name: "pi.things/RequestInbox/Page",
	contract: RequestInbox,
	args: {
		closed: Schema.Boolean,
		limit: Schema.Int,
	},
	params: () => ({}),
	pageSchema: RequestInboxPageSchema,
	cursorSchema: Schema.String,
	items: (page): ReadonlyArray<RequestInboxRowType> => page.rows,
	key: (item) => item.request,
	next: (lastPage) => (lastPage.next !== undefined ? Option.some(lastPage.next) : Option.none()),
	staleTime: "5 seconds",
	run: (ref, args, cursor, ctx) =>
		ref.page(
			{
				closed: args.closed,
				limit: args.limit,
				...(Option.isSome(cursor) ? { after: cursor.value as never } : {}),
			},
			ctx,
		),
});

/** Layer bundling all extra standard list queries, paged commands, `FilePolicy`, `RequestInbox`, and `SetMyMarkCommand`. */
export const ExtraStandardQueriesLayer = Layer.mergeAll(
	LoadMoreSelectionList.layer,
	ArchivedListPaged.layer,
	AgentsPickerPaged.layer,
	SearchAgentsPicker.layer,
	ShareListQuery.layer,
	RolePlacesQuery.layer,
	PickerListQuery.layer,
	AllPeopleQuery.layer,
	FilePolicyQuery.layer,
	RequestInboxRevisionQuery.layer,
	RequestInboxInfiniteQuery.layer,
	SetMyMarkCommand.layer,
);
