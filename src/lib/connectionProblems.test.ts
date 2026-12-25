import { describe, expect, it } from "vitest";

import { describeInvalidBaseUrl, describeRequestError } from "./connectionProblems";

describe("describeInvalidBaseUrl", () => {
	it.each(["http://192.168.1.5:25000", "https://127.0.0.1:25000/", "HTTPS://bot.example/panel"])(
		"accepts %s",
		(url) => {
			expect(describeInvalidBaseUrl(url)).toBeUndefined();
		},
	);

	it.each(["localhost:25000", "192.168.1.5:25000", "bot.example", "ftp://bot.example", "https://"])(
		"asks for a full URL instead of %s",
		(url) => {
			expect(describeInvalidBaseUrl(url)).toContain("starts with http:// or https://");
		},
	);

	it.each(["https://me:hunter2@bot.example", "https://me@bot.example", "https://:hunter2@bot.example"])(
		"rejects credentials without repeating them (%s)",
		(url) => {
			const problem = describeInvalidBaseUrl(url);
			expect(problem).toContain("Remove the username and password");
			expect(problem).not.toMatch(/me@|hunter2/);
		},
	);
});

describe("describeRequestError", () => {
	const fetchFailed = (cause: object) => new TypeError("fetch failed", { cause });

	it.each(["DEPTH_ZERO_SELF_SIGNED_CERT", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"])(
		"names a certificate problem (%s)",
		(code) => {
			expect(describeRequestError(fetchFailed({ code, message: "x" }))).toBe(
				`HTTPS certificate not trusted (${code}).`,
			);
		},
	);

	it("suggests http:// when the bot does not use HTTPS", () => {
		const cause = { code: "ERR_SSL_WRONG_VERSION_NUMBER", message: "C0F20000:error:0A00010B:SSL routines" };
		expect(describeRequestError(fetchFailed(cause))).toContain("Try http://");
	});

	it("uses the message of any other cause", () => {
		const cause = { code: "ECONNREFUSED", message: "connect ECONNREFUSED 127.0.0.1:1" };
		expect(describeRequestError(fetchFailed(cause))).toBe("connect ECONNREFUSED 127.0.0.1:1");
	});

	it("falls back to the code when the cause has no message", () => {
		expect(describeRequestError(fetchFailed({ code: "ECONNREFUSED", message: "" }))).toBe("ECONNREFUSED");
	});

	it("falls back to the error itself when it has no cause", () => {
		expect(describeRequestError(new Error("network down"))).toBe("Error: network down");
	});
});
