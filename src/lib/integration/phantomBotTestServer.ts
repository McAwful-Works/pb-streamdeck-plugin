/**
 * Minimal local HTTP(S) server that mimics PhantomBot panel routes used by {@link ../phantomBot}
 * (`PUT /dbquery`, `GET /authcheck`, `GET /dbquery?table=modules&tableExists`).
 *
 * @module
 */
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type PhantomBotLikeServer = {
	baseUrl: string;
	expectedWebauth: string;
	/** Last `PUT /dbquery` request headers (after the request body has been consumed). */
	getLastDbQueryHeaders: () => Record<string, string | undefined> | undefined;
	/** Body of the last `PUT /dbquery`. */
	getLastDbQueryBody: () => string | undefined;
	/** Every request received, as `METHOD /path`, in order. */
	getRequests: () => string[];
	close: () => Promise<void>;
};

type ServerOptions = {
	expectedWebauth?: string;
	dbQueryStatus?: number;
	/** Body for an authenticated `PUT /dbquery`: `event posted` on bots without command results. */
	dbQueryBody?: string;
	/**
	 * Whether the bot has `/authcheck` (PhantomBot 3.24.6.0+). When false, a request to it with
	 * credentials, valid or not, is redirected (303) to `/dbquery`, like older bots. Default true.
	 */
	hasAuthCheck?: boolean;
	/** Response for authenticated `GET /authcheck`. */
	authCheckStatus?: number;
	authCheckBody?: string;
	/** Deprecated fallback probe: authenticated `GET /dbquery?table=modules&tableExists` (older PhantomBot). */
	legacyDbQueryStatus?: number;
	legacyDbQueryBody?: string;
	/** Origin to redirect every request to (301), like PhantomBot's upgrade from HTTP to HTTPS. */
	redirectTo?: string;
};

type ListenerState = {
	lastDbQueryHeaders?: Record<string, string | undefined>;
	lastDbQueryBody?: string;
	requests: string[];
};

async function readRequestBody(req: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString("utf8");
}

function pickHeader(req: IncomingMessage, name: string): string | undefined {
	const v = req.headers[name];
	if (v === undefined) return undefined;
	return Array.isArray(v) ? v[0] : v;
}

function createPhantomBotListener(
	{
		expectedWebauth = "integration-webauth",
		dbQueryStatus = 200,
		dbQueryBody = "ok",
		hasAuthCheck = true,
		authCheckStatus = 200,
		authCheckBody = "PBok",
		legacyDbQueryStatus = 200,
		legacyDbQueryBody = '{"table":{"table_name":"modules","exists":true}}',
		redirectTo,
	}: ServerOptions,
	state: ListenerState,
): (req: IncomingMessage, res: ServerResponse) => void {
	return (req, res) => {
		void (async () => {
			try {
				const webauth = req.headers["webauth"];
				const okAuth = webauth === expectedWebauth;
				state.requests.push(`${req.method} ${req.url}`);

				if (redirectTo) {
					await readRequestBody(req);
					res.writeHead(301, { Location: `${redirectTo}${req.url}` }).end();
					return;
				}

				if (req.method === "PUT" && req.url === "/dbquery") {
					state.lastDbQueryBody = await readRequestBody(req);
					state.lastDbQueryHeaders = {
						user: pickHeader(req, "user"),
						message: pickHeader(req, "message"),
						webauth: pickHeader(req, "webauth"),
						result: pickHeader(req, "result"),
					};
					if (!okAuth) {
						res.writeHead(401, { "Content-Type": "text/plain" }).end("unauthorized");
						return;
					}
					res.writeHead(dbQueryStatus, { "Content-Type": "text/plain" }).end(dbQueryBody);
					return;
				}

				if (req.url === "/authcheck") {
					await readRequestBody(req);
					if (!hasAuthCheck) {
						if (webauth === undefined) res.writeHead(404).end();
						else res.writeHead(303, { Location: "/dbquery" }).end();
						return;
					}
					if (!okAuth) {
						res.writeHead(401, { "Content-Type": "text/plain" }).end("unauthorized");
						return;
					}
					if (req.method !== "GET" && req.method !== "HEAD") {
						res.writeHead(405).end();
						return;
					}
					res.writeHead(authCheckStatus, { "Content-Type": "text/plain" }).end(authCheckBody);
					return;
				}

				// Like PhantomBot, `GET /dbquery` without a table is a 400. A followed `/authcheck`
				// redirect would land here.
				if (req.method === "GET" && req.url === "/dbquery") {
					await readRequestBody(req);
					res.writeHead(okAuth ? 400 : 401).end();
					return;
				}

				if (
					req.method === "GET" &&
					req.url?.startsWith("/dbquery?") &&
					req.url.includes("table=modules") &&
					req.url.includes("tableExists")
				) {
					await readRequestBody(req);
					if (!okAuth) {
						res.writeHead(401, { "Content-Type": "application/json" }).end("{}");
						return;
					}
					res.writeHead(legacyDbQueryStatus, { "Content-Type": "application/json" }).end(legacyDbQueryBody);
					return;
				}

				res.writeHead(404).end();
			} catch {
				res.writeHead(500).end();
			}
		})().catch(() => {
			if (!res.writableEnded) res.writeHead(500).end();
		});
	};
}

/** Listens on an ephemeral port on `127.0.0.1` with the server that `createServer` builds. */
async function start(
	scheme: "http" | "https",
	options: ServerOptions,
	createServer: (listener: http.RequestListener) => http.Server,
): Promise<PhantomBotLikeServer> {
	const state: ListenerState = { requests: [] };
	const server = createServer(createPhantomBotListener(options, state));
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});

	return {
		baseUrl: `${scheme}://127.0.0.1:${(server.address() as AddressInfo).port}`,
		expectedWebauth: options.expectedWebauth ?? "integration-webauth",
		getLastDbQueryHeaders: () => state.lastDbQueryHeaders,
		getLastDbQueryBody: () => state.lastDbQueryBody,
		getRequests: () => [...state.requests],
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.close((err) => (err ? reject(err) : resolve()));
			}),
	};
}

/** Serves `PUT /dbquery`, `GET /authcheck`, and legacy `GET /dbquery?table=modules&tableExists` over **HTTP**. */
export function startPhantomBotLikeHttpServer(options: ServerOptions): Promise<PhantomBotLikeServer> {
	return start("http", options, (listener) => http.createServer(listener));
}

const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

/**
 * Same routes as {@link startPhantomBotLikeHttpServer}, over **HTTPS** with a **self-signed**
 * certificate (CN and SAN `127.0.0.1`). Use with {@link ../phantomBot} `allowInsecureTls: true`, like
 * many PhantomBot panels with default certs.
 */
export function startPhantomBotLikeHttpsServer(options: ServerOptions): Promise<PhantomBotLikeServer> {
	const key = fs.readFileSync(path.join(fixtureDir, "test-key.pem"));
	const cert = fs.readFileSync(path.join(fixtureDir, "test-cert.pem"));
	return start("https", options, (listener) => https.createServer({ key, cert }, listener));
}
