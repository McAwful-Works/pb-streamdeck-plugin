/**
 * Plugin entry: registers Stream Deck actions and handles messages from the
 * property inspector (for example the PhantomBot connection test).
 *
 * @module
 */
import streamDeck from "@elgato/streamdeck";

import { RunCommandAction } from "./actions/runCommand";
import { describeInvalidBaseUrl, describeRequestError } from "./lib/connectionProblems";
import { testPhantomBotConnection } from "./lib/phantomBot";
import { connection } from "./lib/streamDeckConnection";
import { toBool } from "./lib/toBool";
import type { PluginGlobalSettings } from "./settings";

streamDeck.logger.setLevel("info");

streamDeck.actions.registerAction(new RunCommandAction());

/** Payload shape the property inspector sends with `sendToPlugin`. */
type InspectorRequest = {
	event?: string;
	/** Identifies the test, so that the inspector can ignore replies to earlier ones. */
	id?: number;
	settings?: PluginGlobalSettings;
};

/**
 * User-facing message for a connection test that got an answer but did not pass.
 *
 * @param status HTTP status of the probe that decided the result.
 */
function describeFailedConnection(status: number): string {
	if (status === 401) return "Token rejected (HTTP 401). Check the webauth token.";
	// A 200 only fails when the body is not PhantomBot's, so reporting the status would mislead.
	if (status === 200) return "Unexpected reply. Check that the URL points to PhantomBot.";
	if (status >= 300 && status < 400) return "The URL redirects to another address. Enter that address instead.";
	return `Failed (HTTP ${status}). Check URL and token.`;
}

/** Tests the connection the inspector describes and words the outcome for its status line. */
async function checkConnection(s: PluginGlobalSettings): Promise<{ ok: boolean; message: string }> {
	const baseUrl = (s.baseUrl ?? "").trim();
	const webauth = (s.webauth ?? "").trim();
	const allowInsecureTls = toBool(s.allowInsecureTls);

	if (!baseUrl || !webauth) return { ok: false, message: "Enter URL and token." };

	const urlProblem = describeInvalidBaseUrl(baseUrl);
	if (urlProblem) return { ok: false, message: urlProblem };

	try {
		if (baseUrl.toLowerCase().startsWith("http://")) {
			streamDeck.logger.warn(
				"PhantomBot connection test: HTTP URL in use (unencrypted transport). Prefer HTTPS when possible.",
			);
		}
		if (allowInsecureTls) {
			streamDeck.logger.warn(
				"PhantomBot connection test: HTTPS without certificate verification (option enabled). MITM risk on untrusted networks.",
			);
		}
		const result = await testPhantomBotConnection({ baseUrl, webauth, allowInsecureTls });
		if (!result.ok) return { ok: false, message: describeFailedConnection(result.status) };
		// The test does not need the username, but every key press does.
		if (!(s.phantomUser ?? "").trim()) return { ok: false, message: "Connected, but enter the bot username too." };
		return { ok: true, message: "Connected." };
	} catch (err) {
		const aborted = err instanceof Error && err.name === "AbortError";
		return {
			ok: false,
			message: aborted ? "Timed out. Check URL and network." : `Can't reach bot. ${describeRequestError(err)}`,
		};
	}
}

/** Handles inspector-driven requests such as `testConnection`. */
streamDeck.ui.onSendToPlugin<InspectorRequest>(async (ev) => {
	const payload = ev.payload ?? {};
	if (payload.event !== "testConnection") return;

	// Addressed to the requesting key: `streamDeck.ui.sendToPropertyInspector` no-ops without a focused inspector.
	await connection.send({
		event: "sendToPropertyInspector",
		context: ev.action.id,
		payload: { event: "connectionResult", id: payload.id, ...(await checkConnection(payload.settings ?? {})) },
	});
});

streamDeck.connect();
