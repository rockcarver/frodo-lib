/**
 * What holds for one call, and for everything that it does, about the secrets of exports and imports. Neither can be set by a
 * tool, a file or the environment: the facade and the MCP tool runtime set them around the calls that they make.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** What an import did with the secrets that it could not open: values kept, values left out, objects left as they are. */
export type UnopenedOutcome = { kept: number; left: number; unchanged: number };

const asGiven = new AsyncLocalStorage<boolean>();
const outcomes = new AsyncLocalStorage<UnopenedOutcome>();

/**
 * Run a call in which the exports and imports of the facade neither encrypt nor open anything and read no key, as the MCP tool
 * runtime does: its results are masked, and its arguments are not opened.
 * @param {() => T} run the call
 * @returns {T} what the call returns
 */
export function withSecretsAsGiven<T>(run: () => T): T {
  return asGiven.run(true, run);
}

/**
 * Whether the exports and imports of this call leave secrets as they are given.
 * @returns {boolean} true inside {@link withSecretsAsGiven}
 */
export function areSecretsAsGiven(): boolean {
  return asGiven.getStore() === true;
}

/**
 * Run an import and count what it does with the secrets that could not be opened. A call inside one counts into the same.
 * @param {(outcome: UnopenedOutcome) => T} run the call, given the count that it fills
 * @returns {T} what the call returns
 */
export function withUnopenedOutcome<T>(
  run: (outcome: UnopenedOutcome) => T
): T {
  const outer = outcomes.getStore();
  if (outer) return run(outer);
  const outcome = { kept: 0, left: 0, unchanged: 0 };
  return outcomes.run(outcome, () => run(outcome));
}

/**
 * The count of the import that this call belongs to.
 * @returns {UnopenedOutcome | undefined} the count, or undefined outside an import of the facade
 */
export function unopenedOutcome(): UnopenedOutcome | undefined {
  return outcomes.getStore();
}
