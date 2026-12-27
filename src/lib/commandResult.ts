/**
 * Reads the outcome PhantomBot reports for a command sent with the `result: true` header.
 *
 * @module
 */

/** Outcome of a command, as reported by PhantomBot. */
export type CommandResult = {
	/** Lowercase status name, such as `ran` or `not_found`. */
	status: string;
	/** Command the status applies to. For an alias of one command, this is the target command. */
	command?: string;
	/** Remaining cooldown in seconds. Only sent with the `cooldown` status. */
	retryAfter?: number;
};

/** Reply to a command from bots that do not report outcomes. */
export const EVENT_POSTED_BODY = "event posted";

/**
 * Statuses that count as success on the key.
 *
 * `pending` is included because the command may still run: an alert would invite a second press,
 * which could run it twice.
 */
const ACCEPTED_STATUSES: ReadonlySet<string> = new Set(["ran", "alias_dispatched", "pending"]);

/** Explanations for the plugin log, by status. */
const REASONS: ReadonlyMap<string, string> = new Map([
	["not_ready", "PhantomBot is still starting, so the command was not run"],
	["not_found", "the command does not exist"],
	["disabled", "the command is disabled"],
	["module_disabled", "the module that owns the command is disabled"],
	["restricted", "the command is restricted to when the stream is online or offline"],
	["paused", "commands are paused"],
	["no_permission", "the configured user does not have permission"],
	["insufficient_points", "the configured user does not have enough points"],
	["cooldown", "the command is on cooldown"],
	["error", "PhantomBot hit an error while checking the command"],
]);

/**
 * Parses the reply to a command.
 *
 * @param body Response body of a successful `PUT /dbquery`.
 * @returns The outcome, or `undefined` when the bot did not report one. Bots without command
 * results ignore the `result` header and reply with {@link EVENT_POSTED_BODY}.
 */
export function parseCommandResult(body: string): CommandResult | undefined {
	try {
		const parsed = JSON.parse(body) as CommandResult | null;
		return typeof parsed?.status === "string" ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/** Whether an outcome should show as success. Statuses this plugin does not know are not success. */
export function isCommandAccepted(result: CommandResult): boolean {
	return ACCEPTED_STATUSES.has(result.status);
}

/**
 * Describes why a command was not accepted, for the plugin log.
 *
 * @param result Outcome for which {@link isCommandAccepted} is false.
 */
export function describeRefusedCommand(result: CommandResult): string {
	const name = result.command ? `!${result.command}` : "command";
	const reason = REASONS.get(result.status) ?? "PhantomBot reported a status this plugin does not know";
	const retry = result.retryAfter === undefined ? "" : `, try again in ${result.retryAfter}s`;
	return `${name} was not run: ${reason}${retry} (${result.status})`;
}
