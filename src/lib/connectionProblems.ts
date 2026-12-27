/**
 * Words connection problems for the plugin log and the property inspector.
 *
 * @module
 */

/**
 * Explains why a bot URL cannot be used.
 *
 * The URL itself is never part of the text, because it may contain a password.
 *
 * @returns The problem, or `undefined` when the URL can be used.
 */
export function describeInvalidBaseUrl(baseUrl: string): string | undefined {
	const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
	if (url?.protocol !== "http:" && url?.protocol !== "https:") {
		return "Enter a full bot URL that starts with http:// or https://.";
	}
	if (url.username || url.password) return "Remove the username and password from the bot URL.";
	return undefined;
}

/**
 * Describes why a request failed without an answer.
 *
 * Undici reports every network failure as `TypeError: fetch failed` and puts the reason in `cause`.
 * A refused `localhost` has a cause with an empty message, so the code is used there.
 */
export function describeRequestError(err: unknown): string {
	const cause = err instanceof Error ? (err.cause as { code?: string; message?: string } | undefined) : undefined;
	if (cause?.code && /CERT|SIGNATURE/.test(cause.code)) return `HTTPS certificate not trusted (${cause.code}).`;
	if (cause?.code === "ERR_SSL_WRONG_VERSION_NUMBER")
		return "The bot does not use HTTPS. Try http:// in the bot URL.";
	return cause?.message || cause?.code || String(err);
}
