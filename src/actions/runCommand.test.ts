import type { KeyDownEvent } from "@elgato/streamdeck";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RunCommandActionSettings } from "../settings";
import { action, SingletonAction } from "../test/streamDeckSdkMock";
import { RunCommandAction } from "./runCommand";

const { streamDeckMock, sendPhantomCommandMock } = vi.hoisted(() => {
	const sendPhantomCommandMock = vi.fn();
	const streamDeckMock = {
		logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
		settings: {
			getGlobalSettings: vi.fn(),
		},
	};
	return { streamDeckMock, sendPhantomCommandMock };
});

vi.mock("@elgato/streamdeck", () => ({
	default: streamDeckMock,
	action,
	SingletonAction,
}));

vi.mock("../lib/phantomBot", () => ({
	sendPhantomCommand: sendPhantomCommandMock,
}));

function keyEvent(
	settings: RunCommandActionSettings,
	actionMocks: {
		isKey: () => boolean;
		showAlert: ReturnType<typeof vi.fn>;
		showOk: ReturnType<typeof vi.fn>;
	},
): KeyDownEvent<RunCommandActionSettings> {
	return {
		action: actionMocks,
		payload: { settings },
	} as unknown as KeyDownEvent<RunCommandActionSettings>;
}

/** Saves usable global settings, with `overrides` on top. */
function useGlobals(overrides: object = {}): void {
	streamDeckMock.settings.getGlobalSettings.mockResolvedValue({
		baseUrl: "https://bot.example/",
		webauth: "s3cret-token",
		phantomUser: "streamer",
		...overrides,
	});
}

describe("RunCommandAction", () => {
	let run: RunCommandAction;

	/** Presses a key that holds `command`, and returns what the key was told to show. */
	async function press(command: string) {
		const key = { isKey: () => true, showAlert: vi.fn(), showOk: vi.fn() };
		await run.onKeyDown(keyEvent({ command }, key));
		return key;
	}

	beforeEach(() => {
		vi.clearAllMocks();
		sendPhantomCommandMock.mockReset();
		useGlobals();
		run = new RunCommandAction();
	});

	afterEach(() => {
		const { info, warn, error } = streamDeckMock.logger;
		expect(JSON.stringify([info, warn, error].map((log) => log.mock.calls))).not.toContain("s3cret-token");
	});

	it("uses the action UUID that the manifest declares", () => {
		const manifest = JSON.parse(fs.readFileSync("com.mcawful.pbstreamdeck.sdPlugin/manifest.json", "utf8"));
		expect(RunCommandAction).toHaveProperty("UUID", manifest.Actions[0].UUID);
	});

	it("returns early when the control is not a key", async () => {
		const ev = keyEvent(
			{ command: "!hi" },
			{
				isKey: () => false,
				showAlert: vi.fn(),
				showOk: vi.fn(),
			},
		);
		await run.onKeyDown(ev);
		expect(streamDeckMock.settings.getGlobalSettings).not.toHaveBeenCalled();
		expect(sendPhantomCommandMock).not.toHaveBeenCalled();
	});

	it.each(["baseUrl", "webauth", "phantomUser"])("shows alert when %s is missing", async (field) => {
		useGlobals({ [field]: " " });
		const { showAlert } = await press("!a");
		expect(showAlert).toHaveBeenCalledOnce();
		expect(streamDeckMock.logger.warn).toHaveBeenCalled();
		expect(sendPhantomCommandMock).not.toHaveBeenCalled();
	});

	it("shows alert, and keeps the password out of the log, when the URL contains credentials", async () => {
		useGlobals({ baseUrl: "https://me:hunter2@bot.example/" });
		const { showAlert } = await press("!a");
		expect(showAlert).toHaveBeenCalledOnce();
		expect(sendPhantomCommandMock).not.toHaveBeenCalled();
		expect(JSON.stringify(streamDeckMock.logger.warn.mock.calls)).not.toContain("hunter2");
	});

	it.each([
		["http://bot.example", false, "unencrypted"],
		["https://bot.example", true, "without certificate verification"],
	])("warns in the log about an insecure connection (%s)", async (baseUrl, allowInsecureTls, warning) => {
		useGlobals({ baseUrl, allowInsecureTls });
		sendPhantomCommandMock.mockResolvedValue({ ok: true, status: 200, body: "event posted" });
		await press("!a");
		expect(streamDeckMock.logger.warn).toHaveBeenCalledWith(expect.stringContaining(warning));
	});

	it("shows only an alert when the reply is not from PhantomBot", async () => {
		sendPhantomCommandMock.mockResolvedValue({ ok: true, status: 200, body: "<html></html>" });
		const { showOk, showAlert } = await press("!a");
		expect(showAlert).toHaveBeenCalledOnce();
		expect(showOk).not.toHaveBeenCalled();
	});

	it("trims the saved settings", async () => {
		useGlobals({ baseUrl: " https://bot.example ", webauth: " s3cret-token ", phantomUser: " streamer " });
		sendPhantomCommandMock.mockResolvedValue({ ok: true, status: 200, body: "event posted" });
		await press("!a");
		expect(sendPhantomCommandMock).toHaveBeenCalledWith(
			expect.objectContaining({
				baseUrl: "https://bot.example",
				webauth: "s3cret-token",
				phantomUser: "streamer",
			}),
		);
	});

	it("shows alert when command is empty", async () => {
		const { showAlert } = await press("  ");
		expect(showAlert).toHaveBeenCalledOnce();
		expect(sendPhantomCommandMock).not.toHaveBeenCalled();
	});

	it("calls PhantomBot and shows OK on HTTP success", async () => {
		sendPhantomCommandMock.mockResolvedValue({ ok: true, status: 200, body: "event posted" });
		const { showOk, showAlert } = await press("follow");
		expect(sendPhantomCommandMock).toHaveBeenCalledWith({
			baseUrl: "https://bot.example/",
			webauth: "s3cret-token",
			phantomUser: "streamer",
			message: "!follow",
			allowInsecureTls: false,
		});
		expect(showOk).toHaveBeenCalledOnce();
		expect(showAlert).not.toHaveBeenCalled();
	});

	it.each(["ran", "alias_dispatched", "pending"])("shows OK when the bot reports %s", async (status) => {
		sendPhantomCommandMock.mockResolvedValue({ ok: true, status: 200, body: "", result: { status } });
		const { showOk, showAlert } = await press("!hello");
		expect(showOk).toHaveBeenCalledOnce();
		expect(showAlert).not.toHaveBeenCalled();
		expect(streamDeckMock.logger.info).toHaveBeenCalledTimes(status === "pending" ? 1 : 0);
	});

	it("shows only an alert, and logs the reason, when the bot refuses the command", async () => {
		sendPhantomCommandMock.mockResolvedValue({
			ok: true,
			status: 200,
			body: "",
			result: { status: "not_found", command: "helo" },
		});
		const { showOk, showAlert } = await press("!helo");
		expect(showAlert).toHaveBeenCalledOnce();
		expect(showOk).not.toHaveBeenCalled();
		expect(streamDeckMock.logger.warn).toHaveBeenCalledWith(
			"PhantomBot: !helo was not run: the command does not exist (not_found).",
		);
	});

	it("shows alert and says the command may have run when the request times out", async () => {
		const err = new Error("aborted");
		err.name = "AbortError";
		sendPhantomCommandMock.mockRejectedValue(err);
		const { showAlert } = await press("!raid");
		expect(showAlert).toHaveBeenCalledOnce();
		expect(streamDeckMock.logger.error).toHaveBeenCalledWith(expect.stringContaining("may still have run"));
	});

	it("shows alert on HTTP error response", async () => {
		sendPhantomCommandMock.mockResolvedValue({ ok: false, status: 403, body: "nope" });
		const { showOk, showAlert } = await press("!clip");
		expect(showAlert).toHaveBeenCalledOnce();
		expect(showOk).not.toHaveBeenCalled();
		expect(streamDeckMock.logger.warn).toHaveBeenCalledWith("PhantomBot HTTP 403: nope");
	});

	it("shows alert when sendPhantomCommand throws", async () => {
		sendPhantomCommandMock.mockRejectedValue(new TypeError("fetch failed", { cause: new Error("network down") }));
		const { showAlert } = await press("!raid");
		expect(showAlert).toHaveBeenCalledOnce();
		expect(streamDeckMock.logger.error).toHaveBeenCalledWith(expect.stringContaining("network down"));
	});

	it("passes allowInsecureTls from globals", async () => {
		useGlobals({ allowInsecureTls: "true" });
		sendPhantomCommandMock.mockResolvedValue({ ok: true, status: 200, body: "event posted" });
		await press("!x");
		expect(sendPhantomCommandMock).toHaveBeenCalledWith(expect.objectContaining({ allowInsecureTls: true }));
	});
});
