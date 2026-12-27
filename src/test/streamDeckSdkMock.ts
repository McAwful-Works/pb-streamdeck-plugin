/**
 * Test doubles for `@elgato/streamdeck` (class decorator + base class only).
 * Default `streamDeck` object is supplied per test file via `vi.mock` + `vi.hoisted`.
 *
 * @module
 */

/** Class decorator the real SDK uses for `SingletonAction` subclasses. Keeps the UUID so tests can read it. */
export function action(opts: { UUID: string }) {
	return <T extends new (...args: never[]) => unknown>(ctor: T): T => Object.assign(ctor, { UUID: opts.UUID });
}

/** Minimal base class so action modules can extend `SingletonAction` under test. */
export class SingletonAction<_TSettings = unknown> {
	constructor() {}
}
