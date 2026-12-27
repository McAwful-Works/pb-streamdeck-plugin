/**
 * Stream Deck action that sends a PhantomBot chat command on key press.
 *
 * @module
 */
import streamDeck, { action, KeyDownEvent, SingletonAction } from "@elgato/streamdeck";

import { asPhantomBotCommandMessage } from "../lib/chatCommandMessage";
import { describeRefusedCommand, EVENT_POSTED_BODY, isCommandAccepted } from "../lib/commandResult";
import { describeInvalidBaseUrl, describeRequestError } from "../lib/connectionProblems";
import { sendPhantomCommand } from "../lib/phantomBot";
import { toBool } from "../lib/toBool";
import type { PluginGlobalSettings, RunCommandActionSettings } from "../settings";

/** Runs one configured `!command` against PhantomBot using global URL, token, and bot user. */
@action({ UUID: "com.mcawful.pbstreamdeck.command" })
export class RunCommandAction extends SingletonAction<RunCommandActionSettings> {
	/**
	 * Reads global and per-key settings, validates them, then `PUT`s to PhantomBot `/dbquery`.
	 *
	 * Shows OK when PhantomBot reports that the command ran, was dispatched, or is still pending, and
	 * an alert when it was refused. Bots that do not report outcomes show OK once they accept the request.
	 *
	 * @param ev Stream Deck key-down event with this key's `command` setting.
	 */
	override async onKeyDown(ev: KeyDownEvent<RunCommandActionSettings>): Promise<void> {
		if (!ev.action.isKey()) return;

		const globals = await streamDeck.settings.getGlobalSettings<PluginGlobalSettings>();
		const baseUrl = (globals.baseUrl ?? "").trim();
		const webauth = (globals.webauth ?? "").trim();
		const phantomUser = (globals.phantomUser ?? "").trim();
		const command = (ev.payload.settings.command ?? "").trim();

		if (!baseUrl || !webauth || !phantomUser) {
			streamDeck.logger.warn("PhantomBot: fill URL, token, and Bot Twitch user (Bot section in inspector).");
			await ev.action.showAlert();
			return;
		}

		const urlProblem = describeInvalidBaseUrl(baseUrl);
		if (urlProblem) {
			streamDeck.logger.warn(`PhantomBot: ${urlProblem}`);
			await ev.action.showAlert();
			return;
		}

		if (!command) {
			streamDeck.logger.warn("PhantomBot: no command on this key.");
			await ev.action.showAlert();
			return;
		}

		const message = asPhantomBotCommandMessage(command);

		const allowInsecureTls = toBool(globals.allowInsecureTls);
		if (baseUrl.toLowerCase().startsWith("http://")) {
			streamDeck.logger.warn("PhantomBot: HTTP URL in use (unencrypted transport). Prefer HTTPS when possible.");
		}
		if (allowInsecureTls) {
			streamDeck.logger.warn(
				"PhantomBot: HTTPS without certificate verification (option enabled). Untrusted networks can impersonate your bot (MITM).",
			);
		}

		try {
			const result = await sendPhantomCommand({
				baseUrl,
				webauth,
				phantomUser,
				message,
				allowInsecureTls,
			});

			if (!result.ok) {
				streamDeck.logger.warn(`PhantomBot HTTP ${result.status}: ${result.body}`);
				await ev.action.showAlert();
				return;
			}

			if (result.result && !isCommandAccepted(result.result)) {
				streamDeck.logger.warn(`PhantomBot: ${describeRefusedCommand(result.result)}.`);
				await ev.action.showAlert();
				return;
			}

			if (!result.result && result.body.trim() !== EVENT_POSTED_BODY) {
				streamDeck.logger.warn("PhantomBot: unexpected reply. Check that the URL points to PhantomBot.");
				await ev.action.showAlert();
				return;
			}

			if (result.result?.status === "pending") {
				streamDeck.logger.info("PhantomBot: the command was sent, but its outcome is not known yet.");
			}
			await ev.action.showOk();
		} catch (err) {
			const timedOut = err instanceof Error && err.name === "AbortError";
			streamDeck.logger.error(
				timedOut
					? "PhantomBot did not reply in time. If the command reached it, it may still have run."
					: `PhantomBot request failed: ${describeRequestError(err)}`,
			);
			await ev.action.showAlert();
		}
	}
}
