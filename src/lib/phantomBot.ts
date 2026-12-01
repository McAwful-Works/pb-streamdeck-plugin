/**
 * HTTP helpers for PhantomBot's authenticated panel API (command execution and connection checks).
 *
 * @module
 */
import { Agent, type RequestInit, fetch as undiciFetch } from "undici";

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

/** Attaches `dispatcher` to a request init when an insecure-TLS agent is in play. */
function withDispatcher(init: RequestInit, dispatcher: Agent | undefined): RequestInit {
	if (!dispatcher) return init;
	return { ...init, dispatcher };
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
 * @param options Base URL, auth headers, command text, and optional TLS behavior.
 * @returns HTTP outcome: `ok` mirrors `fetch` response ok, plus status code and response body text.
 * @see https://github.com/PhantomBot/PhantomBot/blob/master/source/tv/phantombot/httpserver/HTTPAuthenticatedHandler.java
 */
export async function sendPhantomCommand(
	options: SendPhantomCommandOptions,
): Promise<{ ok: boolean; status: number; body: string }> {
	const base = options.baseUrl.replace(/\/$/, "");
	const url = `${base}/dbquery`;

	const headers: Record<string, string> = {
		user: options.phantomUser,
		message: options.message,
		webauth: options.webauth,
	};

	const dispatcher = createInsecureTlsAgent(options.allowInsecureTls);

	try {
		const res = await undiciFetch(url, withDispatcher({ method: "PUT", headers }, dispatcher));
		const body = await res.text();
		return { ok: res.ok, status: res.status, body };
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

/**
 * Issues a single probe request under its own abort budget.
 *
 * Each probe gets a fresh {@link AbortController} so a slow first probe cannot consume the
 * budget of the one after it.
 *
 * @param url Absolute URL to probe.
 * @param init Request init (method, headers, and optional insecure-TLS dispatcher).
 * @returns Status code and response body text.
 * @throws `AbortError` when the request exceeds {@link PROBE_TIMEOUT_MS}, or the underlying
 * network error when the request fails outright.
 */
async function probeWithTimeout(url: string, init: RequestInit): Promise<{ status: number; body: string }> {
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

	try {
		const res = await undiciFetch(url, { ...init, signal: controller.signal });
		const body = await res.text();
		return { status: res.status, body };
	} finally {
		clearTimeout(timeoutId);
	}
}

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
 * {@link testPhantomBotConnection} gets an inconclusive answer from a **current** bot: an
 * `http://` URL that the bot redirects to HTTPS (301), or a proxy that blocks `/authcheck`.
 * Those cases need their own handling first.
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
	const res = await probeWithTimeout(url, withDispatcher({ method: "GET", headers }, dispatcher));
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
 * Step 1 does not follow redirects. Bots without `/authcheck` redirect it to `/dbquery` (303),
 * which would hide the fact that the endpoint is missing, and a followed redirect would also send
 * the `webauth` header to whatever host it points at.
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
		const authRes = await probeWithTimeout(
			authCheckUrl,
			withDispatcher({ method: "GET", headers, redirect: "manual" }, dispatcher),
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
