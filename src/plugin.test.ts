import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { action, SingletonAction } from "./test/streamDeckSdkMock";

const { streamDeckMock, testPhantomBotConnection, connectionSend, getInspectorHandler } = vi.hoisted(() => {
	const testPhantomBotConnection = vi.fn();
	const connectionSend = vi.fn().mockResolvedValue(undefined);
	let inspectorHandler: ((ev: unknown) => Promise<void>) | undefined;

	const streamDeckMock = {
		logger: { setLevel: vi.fn(), warn: vi.fn(), error: vi.fn() },
		actions: { registerAction: vi.fn() },
		ui: {
			onSendToPlugin: vi.fn((fn: (ev: unknown) => Promise<void>) => {
				inspectorHandler = fn;
			}),
		},
		connect: vi.fn(),
		settings: { getGlobalSettings: vi.fn() },
	};

	return {
		streamDeckMock,
		testPhantomBotConnection,
		connectionSend,
		getInspectorHandler: () => {
			if (!inspectorHandler) {
				throw new Error("Inspector handler was not registered (plugin not loaded?)");
			}
			return inspectorHandler;
		},
	};
});

vi.mock("@elgato/streamdeck", () => ({
	default: streamDeckMock,
	action,
	SingletonAction,
}));

vi.mock("./lib/streamDeckConnection", () => ({
	connection: {
		send: (...args: unknown[]) => connectionSend(...args),
	},
}));

vi.mock("./lib/phantomBot", () => ({
	testPhantomBotConnection: (...args: unknown[]) => testPhantomBotConnection(...args),
}));

describe("plugin inspector (testConnection)", () => {
	beforeAll(async () => {
		vi.resetModules();
		await import("./plugin");
	});

	beforeEach(() => {
		vi.clearAllMocks();
		testPhantomBotConnection.mockReset();
		connectionSend.mockResolvedValue(undefined);
	});

	afterEach(() => {
		const { warn, error } = streamDeckMock.logger;
		const output = [warn.mock.calls, error.mock.calls, connectionSend.mock.calls];
		expect(JSON.stringify(output)).not.toContain("s3cret-token");
	});

	it("registers the action and connects to Stream Deck", async () => {
		vi.resetModules();
		await import("./plugin");
		expect(streamDeckMock.actions.registerAction).toHaveBeenCalledOnce();
		expect(streamDeckMock.connect).toHaveBeenCalledOnce();
	});

	it("does nothing when event is not testConnection", async () => {
		await getInspectorHandler()({
			payload: { event: "somethingElse", settings: {} },
			action: { id: "ctx-1" },
		});
		expect(connectionSend).not.toHaveBeenCalled();
		expect(testPhantomBotConnection).not.toHaveBeenCalled();
	});

	it.each([
		{ baseUrl: "", webauth: "x" },
		{ baseUrl: "https://bot/", webauth: " " },
	])("sends failure when URL or token is missing (%o)", async (settings) => {
		await getInspectorHandler()({
			payload: { event: "testConnection", settings },
			action: { id: "ctx-2" },
		});
		expect(testPhantomBotConnection).not.toHaveBeenCalled();
		expect(connectionSend).toHaveBeenCalledWith({
			event: "sendToPropertyInspector",
			context: "ctx-2",
			payload: {
				event: "connectionResult",
				ok: false,
				message: "Enter URL and token.",
			},
		});
	});

	it("rejects an unusable URL without sending a request", async () => {
		await getInspectorHandler()({
			payload: {
				event: "testConnection",
				settings: { baseUrl: "localhost:25000", webauth: "s3cret-token" },
			},
			action: { id: "ctx-2" },
		});
		expect(testPhantomBotConnection).not.toHaveBeenCalled();
		expect(connectionSend).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: expect.objectContaining({
					ok: false,
					message: expect.stringContaining("http:// or https://") as string,
				}) as object,
			}),
		);
	});

	it("asks for the bot username when the connection works without one", async () => {
		testPhantomBotConnection.mockResolvedValue({ ok: true, status: 200, body: "PBok" });
		await getInspectorHandler()({
			payload: {
				event: "testConnection",
				settings: { baseUrl: "https://bot/", webauth: "s3cret-token", phantomUser: " " },
			},
			action: { id: "ctx-3" },
		});
		expect(connectionSend).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: {
					event: "connectionResult",
					ok: false,
					message: "Connected, but enter the bot username too.",
				},
			}),
		);
	});

	it("sends success, with the id of the test, when the probe returns ok", async () => {
		testPhantomBotConnection.mockResolvedValue({ ok: true, status: 200, body: "PBok" });
		await getInspectorHandler()({
			payload: {
				event: "testConnection",
				id: 42,
				settings: { baseUrl: "https://bot/", webauth: " s3cret-token ", phantomUser: "streamer" },
			},
			action: { id: "ctx-3" },
		});
		expect(testPhantomBotConnection).toHaveBeenCalledWith({
			baseUrl: "https://bot/",
			webauth: "s3cret-token",
			allowInsecureTls: false,
		});
		expect(connectionSend).toHaveBeenCalledWith({
			event: "sendToPropertyInspector",
			context: "ctx-3",
			payload: {
				event: "connectionResult",
				id: 42,
				ok: true,
				message: "Connected.",
			},
		});
	});

	it.each([
		[401, "Token rejected (HTTP 401). Check the webauth token."],
		[200, "Unexpected reply. Check that the URL points to PhantomBot."],
		[301, "The URL redirects to another address. Enter that address instead."],
		[503, "Failed (HTTP 503). Check URL and token."],
	])("sends a failure message when the probe is not ok (HTTP %i)", async (status, message) => {
		testPhantomBotConnection.mockResolvedValue({ ok: false, status, body: "" });
		await getInspectorHandler()({
			payload: {
				event: "testConnection",
				settings: { baseUrl: "https://bot/", webauth: "bad" },
			},
			action: { id: "ctx-4" },
		});
		expect(connectionSend).toHaveBeenCalledWith({
			event: "sendToPropertyInspector",
			context: "ctx-4",
			payload: {
				event: "connectionResult",
				ok: false,
				message,
			},
		});
	});

	it("maps AbortError to timeout message", async () => {
		const err = new Error("aborted");
		err.name = "AbortError";
		testPhantomBotConnection.mockRejectedValue(err);
		await getInspectorHandler()({
			payload: {
				event: "testConnection",
				settings: { baseUrl: "https://bot/", webauth: "x" },
			},
			action: { id: "ctx-5" },
		});
		expect(connectionSend).toHaveBeenCalledWith({
			event: "sendToPropertyInspector",
			context: "ctx-5",
			payload: {
				event: "connectionResult",
				ok: false,
				message: "Timed out. Check URL and network.",
			},
		});
	});

	it("shows the cause of other errors", async () => {
		const cause = Object.assign(new Error("self-signed certificate"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" });
		testPhantomBotConnection.mockRejectedValue(new TypeError("fetch failed", { cause }));
		await getInspectorHandler()({
			payload: {
				event: "testConnection",
				settings: { baseUrl: "https://localhost:1", webauth: "s3cret-token" },
			},
			action: { id: "ctx-6" },
		});
		expect(connectionSend).toHaveBeenCalledWith(
			expect.objectContaining({
				context: "ctx-6",
				payload: expect.objectContaining({
					ok: false,
					message: "Can't reach bot. HTTPS certificate not trusted (DEPTH_ZERO_SELF_SIGNED_CERT).",
				}),
			}),
		);
	});

	it("passes allowInsecureTls from inspector settings", async () => {
		testPhantomBotConnection.mockResolvedValue({ ok: true, status: 200, body: "PBok" });
		await getInspectorHandler()({
			payload: {
				event: "testConnection",
				settings: {
					baseUrl: "https://bot/",
					webauth: "x",
					allowInsecureTls: 1,
				},
			},
			action: { id: "ctx-7" },
		});
		expect(testPhantomBotConnection).toHaveBeenCalledWith(expect.objectContaining({ allowInsecureTls: true }));
	});
});
