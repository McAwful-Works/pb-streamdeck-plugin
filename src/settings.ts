/**
 * Shared Stream Deck plugin settings types (global vs per-action).
 *
 * @module
 */

/**
 * Plugin-wide settings (Stream Deck global settings). Persisted once for the plugin, not per key.
 */
export type PluginGlobalSettings = {
	baseUrl?: string;
	/** PhantomBot panel webauth token (HTTP header `webauth`). */
	webauth?: string;
	/** Twitch/channel name PhantomBot uses for command permission checks (HTTP header `user`). */
	phantomUser?: string;
	/**
	 * When true, HTTPS requests skip TLS certificate verification (`rejectUnauthorized: false`).
	 * Use for self-signed certs, local dev, or broken chains. Only affects `http://` URLs when the bot redirects them to HTTPS.
	 */
	allowInsecureTls?: boolean;
};

/**
 * Per-key settings for the Run command action: chat command text only.
 */
export type RunCommandActionSettings = {
	command?: string;
};
