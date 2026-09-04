/**
 * Stub for the `server-only` package under vitest.
 *
 * `server-only` exists to make a CLIENT bundle fail loudly if it ever imports server code. A node
 * test never produces a client bundle, so the guard has nothing to protect here — but its absence
 * from node's resolution would otherwise stop every server module from loading at all.
 */
export {};
