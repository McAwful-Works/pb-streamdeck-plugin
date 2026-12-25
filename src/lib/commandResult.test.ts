import { describe, expect, it } from "vitest";

import { describeRefusedCommand, isCommandAccepted, parseCommandResult } from "./commandResult";

describe("parseCommandResult", () => {
	it("reads the status, command, and cooldown", () => {
		expect(parseCommandResult('{"status":"cooldown","command":"hello","retryAfter":5}')).toEqual({
			status: "cooldown",
			command: "hello",
			retryAfter: 5,
		});
	});

	it.each(["event posted", "", "null", "[]", '"ran"', "{}", '{"status":1}'])(
		"returns undefined when the bot did not report an outcome (%j)",
		(body) => {
			expect(parseCommandResult(body)).toBeUndefined();
		},
	);
});

describe("describeRefusedCommand", () => {
	it.each([
		"not_ready",
		"not_found",
		"disabled",
		"module_disabled",
		"restricted",
		"paused",
		"no_permission",
		"insufficient_points",
		"cooldown",
		"error",
	])("refuses %s and explains it", (status) => {
		expect(isCommandAccepted({ status })).toBe(false);
		expect(describeRefusedCommand({ status })).not.toContain("does not know");
	});

	it("includes the remaining cooldown", () => {
		expect(describeRefusedCommand({ status: "cooldown", command: "hello", retryAfter: 5 })).toBe(
			"!hello was not run: the command is on cooldown, try again in 5s (cooldown)",
		);
	});

	it("refuses a status it does not know, and still reports it", () => {
		expect(isCommandAccepted({ status: "some_future_status" })).toBe(false);
		expect(describeRefusedCommand({ status: "some_future_status" })).toBe(
			"command was not run: PhantomBot reported a status this plugin does not know (some_future_status)",
		);
	});
});
