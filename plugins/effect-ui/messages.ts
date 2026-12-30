import { effectUiPlugin } from "./plugin.ts";

export const messages = effectUiPlugin.messages({
	en: {
		platformUnavailable: "Effect UI runtime is not available. Enable the igouss.effect-ui plugin to view this panel.",
		loading: "Loading...",
		notAvailable: "Not available.",
		unexpectedError: "Something went wrong while rendering this panel.",
		retry: "Retry",
		clearSearch: "Clear search",
		cancel: "Cancel",
		confirm: "Confirm",
		close: "Close",
	},
	de: {
		platformUnavailable:
			"Die Effect-UI-Laufzeit ist nicht verfügbar. Aktiviere das Plugin igouss.effect-ui, um diese Ansicht anzuzeigen.",
		loading: "Wird geladen...",
		notAvailable: "Nicht verfügbar.",
		unexpectedError: "Beim Darstellen dieser Ansicht ist ein Fehler aufgetreten.",
		retry: "Erneut versuchen",
		clearSearch: "Suche leeren",
		cancel: "Abbrechen",
		confirm: "Bestätigen",
		close: "Schließen",
	},
});
