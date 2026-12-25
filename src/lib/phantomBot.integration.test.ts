import { afterEach, describe, expect, it } from "vitest";

import { startPhantomBotLikeHttpServer, startPhantomBotLikeHttpsServer } from "./integration/phantomBotTestServer";
import { sendPhantomCommand, testPhantomBotConnection } from "./phantomBot";

const AUTHCHECK = "GET /authcheck";
const FALLBACK = "GET /dbquery?table=modules&tableExists";

describe("phantomBot (integration, real HTTP)", () => {
	let server: Awaited<ReturnType<typeof startPhantomBotLikeHttpServer>>;

	afterEach(async () => {
		if (server) await server.close();
	});

	it("testPhantomBotConnection succeeds against /authcheck with valid webauth", async () => {
		server = await startPhantomBotLikeHttpServer({});
		const result = await testPhantomBotConnection({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
		});
		expect(result).toEqual({ ok: true, status: 200, body: "PBok" });
		expect(server.getRequests()).toEqual([AUTHCHECK]);
	});

	it("testPhantomBotConnection fails without a fallback when webauth does not match", async () => {
		server = await startPhantomBotLikeHttpServer({});
		const result = await testPhantomBotConnection({
			baseUrl: server.baseUrl,
			webauth: "wrong-token",
		});
		expect(result.ok).toBe(false);
		expect(result.status).toBe(401);
		expect(server.getRequests()).toEqual([AUTHCHECK]);
	});

	// The request list proves the 303 was not followed: that would add a `GET /dbquery`.
	it("falls back on bots without /authcheck, without following their redirect", async () => {
		server = await startPhantomBotLikeHttpServer({ hasAuthCheck: false });
		const result = await testPhantomBotConnection({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
		});
		expect(result).toEqual({
			ok: true,
			status: 200,
			body: '{"table":{"table_name":"modules","exists":true}}',
		});
		expect(server.getRequests()).toEqual([AUTHCHECK, FALLBACK]);
	});

	it("fails on bots without /authcheck when webauth does not match", async () => {
		server = await startPhantomBotLikeHttpServer({ hasAuthCheck: false });
		const result = await testPhantomBotConnection({
			baseUrl: server.baseUrl,
			webauth: "wrong-token",
		});
		expect(result.ok).toBe(false);
		expect(result.status).toBe(401);
		expect(server.getRequests()).toEqual([AUTHCHECK, FALLBACK]);
	});

	// A server error on /authcheck is deliberately not fatal on its own: the fallback decides.
	it("falls back when /authcheck returns a server error", async () => {
		server = await startPhantomBotLikeHttpServer({ authCheckStatus: 503, authCheckBody: "" });
		const result = await testPhantomBotConnection({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
		});
		expect(result).toEqual({
			ok: true,
			status: 200,
			body: '{"table":{"table_name":"modules","exists":true}}',
		});
	});

	it("surfaces the bot's HTTP error when /authcheck and the fallback both fail", async () => {
		server = await startPhantomBotLikeHttpServer({
			authCheckStatus: 503,
			authCheckBody: "",
			legacyDbQueryStatus: 503,
			legacyDbQueryBody: "bot unavailable",
		});
		const result = await testPhantomBotConnection({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
		});
		expect(result).toEqual({ ok: false, status: 503, body: "bot unavailable" });
	});

	it("fails when the server answers 200 to both probes but is not PhantomBot", async () => {
		server = await startPhantomBotLikeHttpServer({
			authCheckBody: "<html></html>",
			legacyDbQueryBody: "<html></html>",
		});
		const result = await testPhantomBotConnection({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
		});
		expect(result).toEqual({ ok: false, status: 200, body: "<html></html>" });
	});

	it("sendPhantomCommand delivers characters that headers cannot hold", async () => {
		server = await startPhantomBotLikeHttpServer({ dbQueryBody: "event posted" });
		const result = await sendPhantomCommand({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
			phantomUser: "streamer",
			message: "!say 😀 €",
		});
		expect(result.ok).toBe(true);
		expect(JSON.parse(server.getLastDbQueryBody()!)).toEqual({ user: "streamer", message: "!say 😀 €" });
	});

	it("sends nothing to another host that the bot's address redirects to", async () => {
		const other = await startPhantomBotLikeHttpsServer({});
		try {
			// Same machine, but a different hostname than the 127.0.0.1 the request goes to.
			const redirectTo = other.baseUrl.replace("127.0.0.1", "localhost");
			server = await startPhantomBotLikeHttpServer({ redirectTo });
			const options = { baseUrl: server.baseUrl, webauth: server.expectedWebauth, allowInsecureTls: true };

			const command = await sendPhantomCommand({ ...options, phantomUser: "streamer", message: "!points" });
			expect(command).toMatchObject({ ok: false, status: 301 });
			expect(await testPhantomBotConnection(options)).toMatchObject({ ok: false, status: 301 });
			expect(other.getRequests()).toEqual([]);
		} finally {
			await other.close();
		}
	});

	it("sendPhantomCommand sends PhantomBot headers and reads the response body", async () => {
		server = await startPhantomBotLikeHttpServer({ dbQueryBody: "event posted" });
		const result = await sendPhantomCommand({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
			phantomUser: "streamer",
			message: "!points",
		});
		expect(result).toEqual({ ok: true, status: 200, body: "event posted" });
		expect(server.getLastDbQueryHeaders()).toEqual({
			user: "streamer",
			message: "!points",
			webauth: server.expectedWebauth,
			result: "true",
		});
	});
});

describe("phantomBot (integration, http:// address of a bot that uses HTTPS)", () => {
	it("follows the bot's redirect for commands and the connection test", async () => {
		const bot = await startPhantomBotLikeHttpsServer({ dbQueryBody: "event posted" });
		const server = await startPhantomBotLikeHttpServer({ redirectTo: bot.baseUrl });
		try {
			const options = { baseUrl: server.baseUrl, webauth: bot.expectedWebauth, allowInsecureTls: true };

			expect(await testPhantomBotConnection(options)).toMatchObject({ ok: true, body: "PBok" });
			const command = await sendPhantomCommand({ ...options, phantomUser: "streamer", message: "!points" });
			expect(command).toMatchObject({ ok: true, body: "event posted" });
			expect(bot.getRequests()).toEqual([AUTHCHECK, "PUT /dbquery"]);
			expect(bot.getLastDbQueryHeaders()).toMatchObject({ user: "streamer", message: "!points" });
		} finally {
			await server.close();
			await bot.close();
		}
	});
});

describe("phantomBot (integration, HTTPS self-signed + allowInsecureTls)", () => {
	let server: Awaited<ReturnType<typeof startPhantomBotLikeHttpsServer>>;

	afterEach(async () => {
		if (server) await server.close();
	});

	it("rejects TLS by default (no allowInsecureTls) so the probe throws", async () => {
		server = await startPhantomBotLikeHttpsServer({});
		await expect(
			testPhantomBotConnection({
				baseUrl: server.baseUrl,
				webauth: server.expectedWebauth,
			}),
		).rejects.toSatisfy((err: unknown) => {
			if (!(err instanceof Error)) return false;
			const fromCause = err.cause instanceof Error ? err.cause.message : String(err.cause ?? "");
			const chain = `${err.message} ${fromCause}`;
			return /CERT|certificate|TLS|SSL|self|signed|verify|UNABLE|authority|unknown|fetch failed/i.test(chain);
		});
	});

	it("testPhantomBotConnection succeeds when allowInsecureTls is true", async () => {
		server = await startPhantomBotLikeHttpsServer({});
		const result = await testPhantomBotConnection({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
			allowInsecureTls: true,
		});
		expect(result).toEqual({ ok: true, status: 200, body: "PBok" });
	});

	it("sendPhantomCommand succeeds over HTTPS with allowInsecureTls", async () => {
		server = await startPhantomBotLikeHttpsServer({ dbQueryBody: "tls-ok" });
		const result = await sendPhantomCommand({
			baseUrl: server.baseUrl,
			webauth: server.expectedWebauth,
			phantomUser: "u",
			message: "!cmd",
			allowInsecureTls: true,
		});
		expect(result).toEqual({ ok: true, status: 200, body: "tls-ok" });
		expect(server.getLastDbQueryHeaders()).toMatchObject({
			user: "u",
			message: "!cmd",
			webauth: server.expectedWebauth,
		});
	});
});
