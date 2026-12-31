// Interactive pure `.ts` `InspectorScreen` view for `igouss.effect-ui-devtools`.
// Re-exports queries, commands, settings, and status views from `./inspector-settings.ts`.

import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { Elanor, matchQueryResult, Ui } from "../../src/web/index.ts";
import { type InspectorEntryFilter, InspectorEntryFilterSchema } from "./contract.ts";
import {
	ClearInspectorSessionCommand,
	ConfigureInspectorCommand,
	INSPECTOR_READ,
	InspectorQuery,
	InspectorSettings,
	InspectorStatus,
	inspectorViewsLayer,
	ListSessionEntriesQuery,
	RequestInspectorControlCommand,
} from "./inspector-settings.ts";

export {
	ClearInspectorSessionCommand,
	ConfigureInspectorCommand,
	INSPECTOR_READ,
	InspectorQuery,
	InspectorSettings,
	InspectorStatus,
	inspectorViewsLayer,
	ListSessionEntriesQuery,
	RequestInspectorControlCommand,
};

const ScreenMessage = UiSchema.TaggedEnum({
	FilterChanged: { filter: InspectorEntryFilterSchema },
	SearchChanged: { query: Schema.String },
	SessionSelected: { session: Schema.String },
	ShowEntryPressed: { session: Schema.String, seq: Schema.Number },
	ResumePressed: { session: Schema.String },
	ClearPressed: { session: Schema.String },
	ControlSucceeded: {},
	ControlFailed: { message: Schema.String },
});

const FILTER_OPTIONS: ReadonlyArray<{ readonly value: InspectorEntryFilter; readonly label: string }> = [
	{ value: "all", label: "All" },
	{ value: "messages", label: "Messages" },
	{ value: "commands", label: "Commands" },
];

const formatComponentName = (component: unknown): string => {
	if (typeof component === "string") return component;
	if (typeof component === "object" && component !== null && "name" in component) {
		const name = (component as { readonly name?: unknown }).name;
		if (typeof name === "string") return name;
	}
	return "";
};

export const InspectorScreen = Html.component({
	name: "EffectUiInspectorScreen",
	props: Schema.Struct({
		workspace: Schema.String,
		thing: Schema.String,
	}),
	model: Schema.Struct({
		filter: InspectorEntryFilterSchema,
		search: Schema.String,
		selectedSession: Schema.NullOr(Schema.String),
		controlError: Schema.NullOr(Schema.String),
	}),
	message: ScreenMessage,
	queries: {
		inspector: {
			query: InspectorQuery,
			args: ({ props }) => ({
				workspace: props.workspace as WorkspaceId,
				thing: props.thing as ThingId,
			}),
		},
		entries: {
			query: ListSessionEntriesQuery,
			args: ({ model, props, queries }) => {
				if (queries.inspector._tag !== "Success") return undefined;
				const sessions = queries.inspector.value.data.sessions;
				const active =
					model.selectedSession ?? sessions.find((s) => s.connected)?.id ?? sessions[0]?.id ?? undefined;
				if (active === undefined) return undefined;
				return {
					workspace: props.workspace,
					thing: props.thing,
					session: active,
					filter: model.filter,
				};
			},
		},
	},
}).make({
	init: () => ({
		filter: "all" as InspectorEntryFilter,
		search: "",
		selectedSession: null,
		controlError: null,
	}),
	update: ($, message) =>
		ScreenMessage.match(message, {
			FilterChanged: ({ filter }) => $.evolve({ filter }),
			SearchChanged: ({ query }) => $.evolve({ search: query }),
			SessionSelected: ({ session }) => $.evolve({ selectedSession: session, controlError: null }),
			ShowEntryPressed: ({ session, seq }) =>
				$.evolve({ controlError: null }).run(
					RequestInspectorControlCommand.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						session,
						kind: "show-entry",
						seq,
					}).pipe(
						Command.match({
							onSuccess: () => ScreenMessage.ControlSucceeded(),
							onFailure: (error) => ScreenMessage.ControlFailed({ message: error.message }),
						}),
					),
				),
			ResumePressed: ({ session }) =>
				$.evolve({ controlError: null }).run(
					RequestInspectorControlCommand.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						session,
						kind: "resume",
					}).pipe(
						Command.match({
							onSuccess: () => ScreenMessage.ControlSucceeded(),
							onFailure: (error) => ScreenMessage.ControlFailed({ message: error.message }),
						}),
					),
				),
			ClearPressed: ({ session }) =>
				$.evolve({ controlError: null }).run(
					ClearInspectorSessionCommand.make({
						workspace: $.props.workspace,
						thing: $.props.thing,
						session,
					}).pipe(
						Command.match({
							onSuccess: () => ScreenMessage.ControlSucceeded(),
							onFailure: (error) => ScreenMessage.ControlFailed({ message: error.message }),
						}),
					),
				),
			ControlSucceeded: () => $.evolve({ controlError: null }),
			ControlFailed: ({ message: errMsg }) => $.evolve({ controlError: errMsg }),
		}),
	view: (h, model) =>
		matchQueryResult(h.queries.inspector, {
			loading: () => h.div(Ui.UiLoadingStatus(h, { key: "inspector-screen", label: "Loading inspector..." })),
			unavailable: () => h.div(Ui.UiNotAvailable(h, { title: "Inspector not available." })),
			failed: (error) => h.div(Ui.UiErrorLine(h, { message: error.message })),
			ready: (snap) => {
				const needle = model.search.trim().toLowerCase();
				const filtered = snap.data.sessions.filter(
					(s) =>
						needle.length === 0 ||
						s.id.toLowerCase().includes(needle) ||
						(s.app ?? "").toLowerCase().includes(needle),
				);
				const activeId =
					model.selectedSession ??
					snap.data.sessions.find((s) => s.connected)?.id ??
					snap.data.sessions[0]?.id ??
					null;
				const activeSession = activeId !== null ? snap.data.sessions.find((s) => s.id === activeId) : undefined;
				const canControl = snap.can.control === true;

				return h.div(
					Ui.UiCard(h, {
						selectable: true,
						children: [
							Ui.UiStack(h, {
								gap: "md",
								children: [
									Ui.UiRow(h, {
										justify: "between",
										align: "center",
										children: [
											Ui.UiRowHeading(h, { title: "Effect UI Inspector" }),
											Ui.UiBadge(h, {
												tone: snap.data.config.streamingEnabled ? "positive" : "neutral",
												children: [snap.data.config.streamingEnabled ? "Streaming" : "Paused"],
											}),
										],
									}),
									Ui.UiSearchField(h, {
										value: model.search,
										placeholder: "Filter sessions...",
										clearLabel: "Clear",
										onChange: (query) => ScreenMessage.SearchChanged({ query }),
									}),
									filtered.length === 0
										? Elanor.EmptyState(h, {
												title: "No Effect UI sessions",
												description:
													"Mount an Effect UI view and enable streaming to inspect live sessions.",
											})
										: Ui.UiStack(h, {
												gap: "xs",
												children: filtered.map((s) =>
													h.div.key(s.id).children(
														Ui.UiPickRow(h, {
															label: s.app ?? s.id,
															description: s.connected ? "Connected" : "Disconnected",
															selected: s.id === activeId,
															onSelect: ScreenMessage.SessionSelected({ session: s.id }),
															trailing: [
																Ui.UiBadge(h, {
																	tone: s.connected ? "positive" : "neutral",
																	children: [`${s.entryCount} entries`],
																}),
															],
														}),
													),
												),
											}),
									model.controlError !== null ? Ui.UiErrorLine(h, { message: model.controlError }) : null,
									activeSession !== undefined
										? Ui.UiStack(h, {
												gap: "sm",
												children: [
													Ui.UiRow(h, {
														justify: "between",
														align: "center",
														wrap: true,
														children: [
															Ui.UiRow(h, {
																gap: "xs",
																children: FILTER_OPTIONS.map((opt) =>
																	Ui.UiButton(h, {
																		hierarchy: model.filter === opt.value ? "primary" : "ghost",
																		size: "sm",
																		onPress: ScreenMessage.FilterChanged({ filter: opt.value }),
																		children: [opt.label],
																	}),
																),
															}),
															Ui.UiRow(h, {
																gap: "xs",
																children: [
																	activeSession.pausedAtSeq !== null && canControl
																		? Ui.UiButton(h, {
																				hierarchy: "secondary",
																				size: "sm",
																				onPress: ScreenMessage.ResumePressed({
																					session: activeSession.id,
																				}),
																				children: ["Resume"],
																			})
																		: null,
																	canControl
																		? Ui.UiButton(h, {
																				hierarchy: "ghost",
																				size: "sm",
																				onPress: ScreenMessage.ClearPressed({
																					session: activeSession.id,
																				}),
																				children: ["Clear"],
																			})
																		: null,
																],
															}),
														],
													}),
													h.queries.entries._tag === "Success"
														? h.queries.entries.value.length === 0
															? Ui.UiRowNote(h, { children: ["No recorded entries."] })
															: Ui.UiStack(h, {
																	gap: "xs",
																	children: h.queries.entries.value.map((entry) => {
																		const label = [
																			`#${entry.seq}`,
																			entry._tag,
																			formatComponentName(entry.component),
																			entry.messageTag ?? "",
																		]
																			.filter((part) => part.length > 0)
																			.join(" · ");
																		return h.div.key(String(entry.seq)).children(
																			Ui.UiRow(h, {
																				justify: "between",
																				align: "center",
																				children: [
																					h.span.attr("data-selectable", "").children(label),
																					canControl && activeSession.connected
																						? Ui.UiButton(h, {
																								hierarchy: "ghost",
																								size: "sm",
																								onPress: ScreenMessage.ShowEntryPressed({
																									session: activeSession.id,
																									seq: entry.seq,
																								}),
																								children: ["Show"],
																							})
																						: null,
																				],
																			}),
																		);
																	}),
																})
														: h.queries.entries._tag === "Failure"
															? Ui.UiErrorLine(h, { message: "Failed to load entries." })
															: Ui.UiLoadingStatus(h, {
																	key: "inspector-entries",
																	label: "Loading entries...",
																}),
												],
											})
										: null,
								],
							}),
						],
					}),
				);
			},
		}),
});
