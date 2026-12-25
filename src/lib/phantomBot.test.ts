import { Agent } from "undici";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendPhantomCommand, testPhantomBotConnection } from "./phantomBot";

const { mockFetch } = vi.hoisted(() => ({
	mockFetch: vi.fn(),
}));

vi.mock("undici", async (importOriginal) => {
	const undici = await importOriginal<typeof import("undici")>();
	return {
		...undici,
		fetch: mockFetch,
	};
});

describe("sendPhantomCommand", () => {
	beforeEach(() => {
		mockFetch.mockReset();
		mockFetch.mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
	});

	it("PUTs to /dbquery with trailing slash stripped from base URL", async () => {
		await sendPhantomCommand({
			baseUrl: "https://bot.example:25000/",
			webauth: "token",
			phantomUser: "channel",
			message: "!ping",
		});

		expect(mockFetch).toHaveBeenCalledTimes(1);
		const [url, init] = mockFetch.mock.calls[0]!;
		expect(String(url)).toBe("https://bot.example:25000/dbquery");
		expect(init).toMatchObject({
			method: "PUT",
			headers: {
				user: "channel",
				message: "!ping",
				webauth: "token",
				result: "true",
			},
		});
	});

	it("returns ok, status, and body text", async () => {
		mockFetch.mockResolvedValue(new Response("not ok", { status: 401, statusText: "Unauthorized" }));

		const result = await sendPhantomCommand({
			baseUrl: "http://127.0.0.1:25000",
			webauth: "w",
			phantomUser: "u",
			message: "!x",
		});

		expect(result).toEqual({ ok: false, status: 401, body: "not ok" });
	});

	const command = { baseUrl: "http://127.0.0.1:25000", webauth: "w", phantomUser: "u", message: "!x" };

	it("returns the outcome when the bot reports one, using a single request", async () => {
		const body = '{"status":"cooldown","command":"x","retryAfter":5}';
		mockFetch.mockResolvedValue(new Response(body, { status: 200 }));

		expect(await sendPhantomCommand(command)).toEqual({
			ok: true,
			status: 200,
			body,
			result: { status: "cooldown", command: "x", retryAfter: 5 },
		});
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("returns no outcome for bots that ignore the result header, using a single request", async () => {
		mockFetch.mockResolvedValue(new Response("event posted", { status: 200 }));

		expect(await sendPhantomCommand(command)).toEqual({ ok: true, status: 200, body: "event posted" });
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("sends characters that fit in a header as a header", async () => {
		await sendPhantomCommand({ ...command, message: "!say café" });

		const init = mockFetch.mock.calls[0]![1] as RequestInit;
		expect(init.headers).toMatchObject({ user: "u", message: "!say café" });
		expect(init.body).toBeUndefined();
	});

	it.each(["!say 😀", "!say 5 €", "!say “hi”"])(
		"sends %s in a JSON body, because headers cannot hold it",
		async (message) => {
			await sendPhantomCommand({ ...command, message });

			const init = mockFetch.mock.calls[0]![1] as RequestInit;
			expect(init.headers).toEqual({ webauth: "w", result: "true" });
			expect(JSON.parse(init.body as string)).toEqual({ user: "u", message });
		},
	);

	it("uses a JSON body for a username that headers cannot hold", async () => {
		await sendPhantomCommand({ ...command, phantomUser: "名前" });

		const init = mockFetch.mock.calls[0]![1] as RequestInit;
		expect(JSON.parse(init.body as string)).toEqual({ user: "名前", message: "!x" });
	});

	const redirect = (status: number, location: string) => new Response("", { status, headers: { location } });

	it.each([301, 302, 307, 308])("follows a redirect to HTTPS on the same hostname (HTTP %i)", async (status) => {
		mockFetch
			.mockResolvedValueOnce(redirect(status, "https://127.0.0.1:25000/dbquery"))
			.mockResolvedValueOnce(new Response("event posted", { status: 200 }));

		expect(await sendPhantomCommand(command)).toEqual({ ok: true, status: 200, body: "event posted" });
		expect(mockFetch).toHaveBeenCalledTimes(2);
		const [url, init] = mockFetch.mock.calls[1]!;
		expect(url).toBe("https://127.0.0.1:25000/dbquery");
		expect(init).toMatchObject({ method: "PUT", redirect: "manual", headers: { webauth: "w", message: "!x" } });
	});

	it.each([
		["another host over HTTPS", "http://127.0.0.1:25000", 301, "https://evil.example/dbquery"],
		["another host over HTTP", "http://127.0.0.1:25000", 302, "http://evil.example/dbquery"],
		["the same host without HTTPS", "http://127.0.0.1:25000", 307, "http://127.0.0.1:8080/dbquery"],
		["another host from HTTPS", "https://bot.example", 308, "https://evil.example/dbquery"],
		["a page to GET", "http://127.0.0.1:25000", 303, "https://127.0.0.1:25000/login"],
		["an invalid address", "http://127.0.0.1:25000", 301, "https://"],
	])("does not follow a redirect to %s", async (_name, baseUrl, status, location) => {
		mockFetch.mockResolvedValueOnce(redirect(status, location));

		expect(await sendPhantomCommand({ ...command, baseUrl })).toMatchObject({ ok: false, status });
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("does not follow a second redirect after the upgrade to HTTPS", async () => {
		mockFetch
			.mockResolvedValueOnce(redirect(301, "https://127.0.0.1:25000/dbquery"))
			.mockResolvedValueOnce(redirect(301, "https://evil.example/dbquery"));

		expect(await sendPhantomCommand(command)).toMatchObject({ ok: false, status: 301 });
		expect(mockFetch).toHaveBeenCalledTimes(2);
	});

	it("does not read an outcome from an HTTP error", async () => {
		const body = '{"status":"ran"}';
		mockFetch.mockResolvedValue(new Response(body, { status: 500 }));

		expect(await sendPhantomCommand(command)).toEqual({ ok: false, status: 500, body });
	});

	it("waits past the bot's 5 second limit, then aborts after 10 seconds, even mid-body", async () => {
		vi.useFakeTimers();
		try {
			mockFetch.mockResolvedValue({ text: () => new Promise(() => {}) });

			void sendPhantomCommand(command);
			const signal = (mockFetch.mock.calls[0]![1] as RequestInit).signal;
			await vi.advanceTimersByTimeAsync(9_999);
			expect(signal?.aborted).toBe(false);
			await vi.advanceTimersByTimeAsync(1);
			expect(signal?.aborted).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it("passes a dispatcher when allowInsecureTls is true, and closes it", async () => {
		const closeSpy = vi.spyOn(Agent.prototype, "close");
		try {
			await sendPhantomCommand({ ...command, baseUrl: "https://selfsigned.local", allowInsecureTls: true });

			const init = mockFetch.mock.calls[0]![1] as RequestInit;
			expect(init.dispatcher).toBeDefined();
			expect(closeSpy).toHaveBeenCalled();
		} finally {
			closeSpy.mockRestore();
		}
	});

	it("does not set dispatcher when allowInsecureTls is false", async () => {
		await sendPhantomCommand({
			baseUrl: "https://ok.example",
			webauth: "w",
			phantomUser: "u",
			message: "!x",
			allowInsecureTls: false,
		});
		expect((mockFetch.mock.calls[0]![1] as RequestInit).dispatcher).toBeUndefined();
	});

	it("does not set dispatcher when allowInsecureTls is omitted", async () => {
		await sendPhantomCommand({
			baseUrl: "https://ok.example",
			webauth: "w",
			phantomUser: "u",
			message: "!x",
		});
		expect((mockFetch.mock.calls[0]![1] as RequestInit).dispatcher).toBeUndefined();
	});
});

/** PhantomBot's reply to `GET /dbquery?table=modules&tableExists`. */
const TABLE_EXISTS_BODY = '{"table":{"table_name":"modules","exists":true}}';

describe("testPhantomBotConnection", () => {
	beforeEach(() => {
		mockFetch.mockReset();
		mockFetch.mockImplementation(() => Promise.resolve(new Response("PBok", { status: 200 })));
	});

	it("GETs /authcheck with webauth header, handling redirects itself, and treats 200 PBok as success", async () => {
		const result = await testPhantomBotConnection({
			baseUrl: "https://host/",
			webauth: "abc",
		});

		expect(result).toEqual({ ok: true, status: 200, body: "PBok" });
		expect(mockFetch).toHaveBeenCalledTimes(1);
		const [url, init] = mockFetch.mock.calls[0]!;
		expect(String(url)).toBe("https://host/authcheck");
		expect(init).toMatchObject({
			method: "GET",
			headers: { webauth: "abc" },
			redirect: "manual",
		});
		expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal);
	});

	it.each([
		["redirected (bot without /authcheck)", 303, ""],
		["redirected without a target", 301, ""],
		["forbidden (proxy blocking the path)", 403, ""],
		["not found", 404, ""],
		["a server error", 503, ""],
		["200 with a body that is not PBok", 200, "<html></html>"],
	])("falls back to GET /dbquery?table=modules&tableExists when /authcheck is %s", async (_name, status, body) => {
		mockFetch
			.mockResolvedValueOnce(new Response(body, { status }))
			.mockResolvedValueOnce(new Response(TABLE_EXISTS_BODY, { status: 200 }));

		const result = await testPhantomBotConnection({
			baseUrl: "https://host/",
			webauth: "abc",
		});

		expect(mockFetch).toHaveBeenCalledTimes(2);
		const [url, init] = mockFetch.mock.calls[1]!;
		expect(String(url)).toBe("https://host/dbquery?table=modules&tableExists");
		expect(init).toMatchObject({ method: "GET", headers: { webauth: "abc" } });
		expect(result).toEqual({ ok: true, status: 200, body: TABLE_EXISTS_BODY });
	});

	it.each([
		["HTML", "<html></html>"],
		["empty", ""],
		["JSON null", "null"],
		["JSON without a table", "{}"],
		["JSON for another table", '{"table":{"table_name":"other","exists":true}}'],
	])("fails when the fallback answers 200 with a body that is not PhantomBot's (%s)", async (_name, body) => {
		mockFetch
			.mockResolvedValueOnce(new Response("", { status: 404 }))
			.mockResolvedValueOnce(new Response(body, { status: 200 }));

		const result = await testPhantomBotConnection({ baseUrl: "https://host", webauth: "abc" });

		expect(result).toEqual({ ok: false, status: 200, body });
	});

	it("does not treat 405 as success", async () => {
		mockFetch.mockImplementation(() => Promise.resolve(new Response("", { status: 405 })));

		const result = await testPhantomBotConnection({ baseUrl: "https://host", webauth: "abc" });

		expect(result).toEqual({ ok: false, status: 405, body: "" });
	});

	it("does not fall back when /authcheck rejects the token", async () => {
		mockFetch.mockResolvedValueOnce(new Response("unauthorized", { status: 401 }));

		const result = await testPhantomBotConnection({
			baseUrl: "https://host/",
			webauth: "bad",
		});

		expect(mockFetch).toHaveBeenCalledTimes(1);
		expect(result).toEqual({ ok: false, status: 401, body: "unauthorized" });
	});

	it("aborts a hung probe after the per-probe timeout and propagates AbortError", async () => {
		vi.useFakeTimers();
		try {
			// Real Undici rejects an aborted request; it never resolves with a synthetic 408 status.
			mockFetch.mockImplementation((_url: string, init?: RequestInit) => {
				return new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						const err = new Error("This operation was aborted");
						err.name = "AbortError";
						reject(err);
					});
				});
			});

			const p = testPhantomBotConnection({ baseUrl: "http://localhost:1", webauth: "x" });
			const rejection = expect(p).rejects.toMatchObject({ name: "AbortError" });
			await vi.advanceTimersByTimeAsync(6_000);
			await rejection;

			// A host that never answered the first probe must not be probed a second time.
			expect(mockFetch).toHaveBeenCalledTimes(1);
			expect((mockFetch.mock.calls[0]![1] as RequestInit).signal?.aborted).toBe(true);
			await vi.runOnlyPendingTimersAsync();
		} finally {
			vi.useRealTimers();
		}
	});

	it("gives the fallback its own abort budget after a slow /authcheck", async () => {
		vi.useFakeTimers();
		try {
			// /authcheck answers just inside its own budget; the fallback must still get a full, fresh one
			// rather than whatever the first probe left over.
			const respondAfter = (ms: number, res: () => Response) => (_url: string, init?: RequestInit) =>
				new Promise<Response>((resolve, reject) => {
					init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
					setTimeout(() => resolve(res()), ms);
				});

			mockFetch
				.mockImplementationOnce(respondAfter(5_900, () => new Response("", { status: 404 })))
				.mockImplementationOnce(respondAfter(5_900, () => new Response(TABLE_EXISTS_BODY, { status: 200 })));

			const p = testPhantomBotConnection({ baseUrl: "http://slow.local", webauth: "x" });
			await vi.advanceTimersByTimeAsync(12_000);

			expect(await p).toEqual({ ok: true, status: 200, body: TABLE_EXISTS_BODY });
			expect(mockFetch).toHaveBeenCalledTimes(2);

			// Each probe must carry its own controller; sharing one is what starved the fallback.
			const authSignal = (mockFetch.mock.calls[0]![1] as RequestInit).signal;
			const legacySignal = (mockFetch.mock.calls[1]![1] as RequestInit).signal;
			expect(legacySignal).not.toBe(authSignal);
			expect(authSignal?.aborted).toBe(false);
			expect(legacySignal?.aborted).toBe(false);
			await vi.runOnlyPendingTimersAsync();
		} finally {
			vi.useRealTimers();
		}
	});

	// Both probes together must finish before the property inspector's 15s watchdog.
	it("aborts a hung fallback after the per-probe timeout", async () => {
		vi.useFakeTimers();
		try {
			mockFetch
				.mockResolvedValueOnce(new Response("", { status: 404 }))
				.mockImplementationOnce(() => new Promise(() => {}));

			void testPhantomBotConnection({ baseUrl: "http://slow.local", webauth: "x" });
			await vi.advanceTimersByTimeAsync(6_000);

			expect(mockFetch).toHaveBeenCalledTimes(2);
			expect((mockFetch.mock.calls[1]![1] as RequestInit).signal?.aborted).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it("clears the timeout when the request finishes", async () => {
		vi.useFakeTimers();
		try {
			const clearSpy = vi.spyOn(globalThis, "clearTimeout");
			await testPhantomBotConnection({ baseUrl: "http://x", webauth: "y" });

			expect(clearSpy).toHaveBeenCalled();
			clearSpy.mockRestore();
			await vi.runOnlyPendingTimersAsync();
		} finally {
			vi.useRealTimers();
		}
	});

	it("passes dispatcher when allowInsecureTls is true", async () => {
		await testPhantomBotConnection({
			baseUrl: "https://x",
			webauth: "w",
			allowInsecureTls: true,
		});
		const init = mockFetch.mock.calls[0]![1] as RequestInit;
		expect(init.dispatcher).toBeDefined();
	});

	it("reuses one insecure-TLS agent across both probes and closes it", async () => {
		const closeSpy = vi.spyOn(Agent.prototype, "close");
		try {
			mockFetch
				.mockResolvedValueOnce(new Response("", { status: 404 }))
				.mockResolvedValueOnce(new Response(TABLE_EXISTS_BODY, { status: 200 }));

			await testPhantomBotConnection({ baseUrl: "https://x", webauth: "w", allowInsecureTls: true });

			expect(mockFetch).toHaveBeenCalledTimes(2);
			// One pooled agent for the whole check, not a fresh one per probe.
			const authDispatcher = (mockFetch.mock.calls[0]![1] as RequestInit).dispatcher;
			const legacyDispatcher = (mockFetch.mock.calls[1]![1] as RequestInit).dispatcher;
			expect(authDispatcher).toBeDefined();
			expect(legacyDispatcher).toBe(authDispatcher);
			expect(closeSpy).toHaveBeenCalled();
		} finally {
			closeSpy.mockRestore();
		}
	});

	it("closes the insecure-TLS agent even when a probe throws", async () => {
		const closeSpy = vi.spyOn(Agent.prototype, "close");
		try {
			mockFetch.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));

			await expect(
				testPhantomBotConnection({ baseUrl: "https://x", webauth: "w", allowInsecureTls: true }),
			).rejects.toThrow("connect ECONNREFUSED");
			expect(closeSpy).toHaveBeenCalled();
		} finally {
			closeSpy.mockRestore();
		}
	});

	it("does not create an agent when allowInsecureTls is omitted", async () => {
		const closeSpy = vi.spyOn(Agent.prototype, "close");
		try {
			await testPhantomBotConnection({ baseUrl: "https://x", webauth: "w" });
			expect((mockFetch.mock.calls[0]![1] as RequestInit).dispatcher).toBeUndefined();
			expect(closeSpy).not.toHaveBeenCalled();
		} finally {
			closeSpy.mockRestore();
		}
	});
});
