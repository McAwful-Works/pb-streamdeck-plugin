/**
 * HTTP helpers for PhantomBot's authenticated panel API (command execution and connection checks).
 *
 * @module
 */
import { Agent, type RequestInit, type Response, fetch as undiciFetch } from "undici";

import { type CommandResult, parseCommandResult } from "./commandResult";

/**
 * Creates an Undici `Agent` with `rejectUnauthorized: false` when insecure HTTPS is requested.
 *
 * Each agent owns a connection pool, so callers must close the one they are handed once their
 * requests are done; building a fresh agent per request accumulates keep-alive sockets in a
 * long-lived plugin process.
 *
 * @param allowInsecureTls Whether the user opted into skipping certificate verification.
 * @returns An agent to dispatch with, or `undefined` to use Undici's global dispatcher.
 */
function createInsecureTlsAgent(allowInsecureTls: boolean | undefined): Agent | undefined {
	if (!allowInsecureTls) return undefined;
	return new Agent({
		connect: { rejectUnauthorized: false },
	});
}

/**
 * Closes an insecure-TLS agent, releasing its pooled sockets.
 *
 * Deliberately not awaited: teardown must not delay the caller's result or replace an
 * in-flight error with a close failure.
 */
function closeAgent(dispatcher: Agent | undefined): void {
	void dispatcher?.close().catch(() => {});
}

/**
 * Target of a redirect that only upgrades `url` to HTTPS on the same hostname, as PhantomBot does
 * for `http://` requests when it uses HTTPS.
 *
 * @returns The HTTPS URL, or `undefined` for any other response.
 */
function getHttpsUpgrade(url: string, res: Response): string | undefined {
	if (![301, 302, 307, 308].includes(res.status)) return undefined;
	const location = res.headers.get("location") ?? "";
	if (!URL.canParse(location, url)) return undefined;

	const from = new URL(url);
	const to = new URL(location, url);
	const isUpgrade = from.protocol === "http:" && to.protocol === "https:" && from.hostname === to.hostname;
	return isUpgrade ? to.href : undefined;
}

/**
 * Issues a request under its own abort budget, which includes the redirect to HTTPS if there is one.
 *
 * Only a redirect to HTTPS on the same hostname is followed. Following any other would hand the
 * webauth token to whatever host it names, so those are returned as the answer.
 *
 * Each request gets a fresh {@link AbortController} so a slow one cannot consume the budget of
 * the one after it.
 *
 * @param url Absolute URL to request.
 * @param init Request init (method, headers, and optional insecure-TLS dispatcher).
 * @param timeoutMs Time allowed for the whole response, including its body.
 * @returns Whether the status is 2xx, the status code, and the response body text.
 * @throws `AbortError` when the request exceeds `timeoutMs`, or the underlying network error
 * when the request fails outright.
 */
async function requestWithTimeout(
	url: string,
	init: RequestInit,
	timeoutMs: number,
): Promise<{ ok: boolean; status: number; body: string }> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

	try {
		const request: RequestInit = { ...init, redirect: "manual", signal: controller.signal };
		let res = await undiciFetch(url, request);
		const upgradedUrl = getHttpsUpgrade(url, res);
		if (upgradedUrl) {
			await res.body?.cancel();
			res = await undiciFetch(upgradedUrl, request);
		}
		const body = await res.text();
		return { ok: res.ok, status: res.status, body };
	} finally {
		clearTimeout(timeoutId);
	}
}

/**
 * Client-side timeout for a command.
 *
 * Must stay well above the 5 seconds PhantomBot waits for an outcome before it replies `pending`,
 * or a slow command would be reported as a failure while it may still run.
 */
const COMMAND_TIMEOUT_MS = 10_000;

/** Options for {@link sendPhantomCommand}. */
export type SendPhantomCommandOptions = {
	baseUrl: string;
	/** PhantomBot panel webauth token. */
	webauth: string;
	phantomUser: string;
	message: string;
	/** Skip TLS certificate verification for HTTPS only (insecure). */
	allowInsecureTls?: boolean;
};

/**
 * Sends a chat command to PhantomBot via authenticated `PUT /dbquery`.
 * PhantomBot runs chat commands when the `message` header starts with `!`; callers should pass text accordingly.
 *
 * The `result` header asks for the outcome of the command. Bots without that feature ignore it, so
 * it is always sent, and the reply itself shows whether the bot supports it.
 *
 * Headers cannot hold characters outside Latin-1, such as emoji, so those commands go in a JSON body.
 * Bots older than 3.17.1.0 do not read one and answer 400.
 *
 * @param options Base URL, auth headers, command text, and optional TLS behavior.
 * @returns HTTP outcome: `ok` mirrors `fetch` response ok, plus status code and response body text.
 * `ok` only means PhantomBot accepted the request: a refused command is also a 200. `result` holds
 * the outcome of the command, and is missing when the bot did not report one.
 * @throws `AbortError` when there is no reply within {@link COMMAND_TIMEOUT_MS} (the command may
 * still have run), or the underlying network error.
 * @see https://github.com/PhantomBot/PhantomBot/pull/3861
 * @see https://github.com/PhantomBot/PhantomBot/blob/master/source/tv/phantombot/httpserver/HTTPAuthenticatedHandler.java
 */
export async function sendPhantomCommand(
	options: SendPhantomCommandOptions,
): Promise<{ ok: boolean; status: number; body: string; result?: CommandResult }> {
	const base = options.baseUrl.replace(/\/$/, "");
	const url = `${base}/dbquery`;

	const command = { user: options.phantomUser, message: options.message };
	const auth = { webauth: options.webauth, result: "true" };
	const fitsInHeaders = /^[\u0000-\u00ff]*$/.test(command.user + command.message);
	const init: RequestInit = fitsInHeaders
		? { method: "PUT", headers: { ...command, ...auth } }
		: { method: "PUT", headers: auth, body: JSON.stringify(command) };

	const dispatcher = createInsecureTlsAgent(options.allowInsecureTls);

	try {
		const res = await requestWithTimeout(url, { ...init, dispatcher }, COMMAND_TIMEOUT_MS);
		return { ...res, result: res.ok ? parseCommandResult(res.body) : undefined };
	} finally {
		closeAgent(dispatcher);
	}
}

/** Options for {@link testPhantomBotConnection}. */
export type TestPhantomBotConnectionOptions = {
	baseUrl: string;
	/** PhantomBot panel webauth token. */
	webauth: string;
	/** Skip TLS certificate verification for HTTPS only (insecure). */
	allowInsecureTls?: boolean;
};

/**
 * Client-side timeout applied to **each** connection probe independently.
 *
 * Both probes run sequentially, so the worst case a caller can observe is twice this value.
 * That ceiling must stay below the property inspector's 15s watchdog (`ui/phantomControl.html`),
 * which otherwise reports "No response" while the plugin is still waiting.
 */
const PROBE_TIMEOUT_MS = 6_000;

/** Body PhantomBot returns from `GET /authcheck` when the credentials are valid. */
const AUTHCHECK_OK_BODY = "PBok";

/**
 * Whether a body is PhantomBot's reply to `GET /dbquery?table=modules&tableExists`.
 *
 * Checking the shape, not just the status, keeps a site that answers 200 to everything from
 * passing the connection test. `exists` is ignored: its value says nothing about the credentials.
 *
 * @deprecated Only used by {@link probeLegacyDbQuery}; remove together with it.
 */
function isTableExistsReply(body: string): boolean {
	try {
		const parsed = JSON.parse(body) as { table?: { table_name?: unknown } } | null;
		return parsed?.table?.table_name === "modules";
	} catch {
		return false;
	}
}

/**
 * Connection probe for bots without `/authcheck` (PhantomBot older than 3.24.6.0).
 *
 * Before removing this, note that it also decides the result whenever step 1 of
 * {@link testPhantomBotConnection} gets an inconclusive answer from a **current** bot, for
 * example because a proxy blocks `/authcheck`. That case needs its own handling first.
 *
 * @deprecated Kept for PhantomBot older than 3.24.6.0. To be removed once those versions are no
 * longer supported; `GET /authcheck` replaces it.
 */
async function probeLegacyDbQuery(
	base: string,
	headers: Record<string, string>,
	dispatcher: Agent | undefined,
): Promise<{ ok: boolean; status: number; body: string }> {
	const url = `${base}/dbquery?table=modules&tableExists`;
	const res = await requestWithTimeout(url, { method: "GET", headers, dispatcher }, PROBE_TIMEOUT_MS);
	return { ok: res.status === 200 && isTableExistsReply(res.body), status: res.status, body: res.body };
}

/**
 * Checks that the bot URL and webauth token work:
 * 1) `GET /authcheck` expecting **200** with body `PBok` (PhantomBot 3.24.6.0+),
 * 2) fallback for older bots (deprecated, see {@link probeLegacyDbQuery}):
 *    `GET /dbquery?table=modules&tableExists` expecting **200** and the matching JSON reply.
 *
 * Each step carries its own {@link PROBE_TIMEOUT_MS} budget, so a slow bot on step 1 still
 * leaves step 2 a full timeout to answer in.
 *
 * Bots without `/authcheck` redirect it to `/dbquery` (303). {@link requestWithTimeout} does not follow
 * that, so step 1 can tell that the endpoint is missing.
 *
 * Any step-1 answer other than success or 401 is treated as "this bot may not have
 * `/authcheck`" and falls through to step 2, which then decides the result.
 *
 * @param options Base URL, webauth header, and optional insecure HTTPS mode.
 * @returns `ok` is true when either probe returns its expected status and body.
 * @throws `AbortError` on timeout, or the underlying network error; callers surface these to the user.
 * @see https://github.com/PhantomBot/PhantomBot/pull/3846
 */
export async function testPhantomBotConnection(
	options: TestPhantomBotConnectionOptions,
): Promise<{ ok: boolean; status: number; body: string }> {
	const base = options.baseUrl.replace(/\/$/, "");
	const authCheckUrl = `${base}/authcheck`;
	const headers: Record<string, string> = { webauth: options.webauth };

	const dispatcher = createInsecureTlsAgent(options.allowInsecureTls);

	try {
		const authRes = await requestWithTimeout(
			authCheckUrl,
			{ method: "GET", headers, dispatcher },
			PROBE_TIMEOUT_MS,
		);
		if (authRes.status === 200 && authRes.body.trim() === AUTHCHECK_OK_BODY) {
			return { ok: true, status: authRes.status, body: authRes.body };
		}

		// Auth is known-bad; skip the fallback to avoid hiding real auth failures.
		if (authRes.status === 401) {
			return { ok: false, status: authRes.status, body: authRes.body };
		}

		return await probeLegacyDbQuery(base, headers, dispatcher);
	} finally {
		closeAgent(dispatcher);
	}
}
