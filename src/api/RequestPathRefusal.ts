import { FrodoError } from '../ops/FrodoError';
import {
  checkRequestPath,
  REQUEST_PATH_ROWS,
  REQUEST_PATH_RULE_TEXT,
  type RequestPathRule,
  type RequestPathVerdict,
} from '../utils/RequestPathGuard';

/**
 * The request was refused before it was sent: the path of its URL leaves what the library meant (see
 * `src/utils/RequestPathGuard.ts` for the rules and the table of routes). The text is fixed for the rule: it never holds the
 * URL, a value or the name of a slot, because the value is text that a caller or a tenant gave. The error has no request
 * configuration, so a retry never sends it again (axios-retry passes on an error that has none), and its `code` is
 * `REQUEST_PATH_REFUSED`.
 */
export class RequestPathRefusedError extends FrodoError {
  /** the rule that refused the path, see `RequestPathRule` */
  readonly rule: RequestPathRule;
  /** the id of the row of the table of routes that refused it, for the rules of a row */
  readonly row?: string;

  constructor({ rule, row }: RequestPathVerdict) {
    const why =
      row !== undefined
        ? REQUEST_PATH_ROWS.find((candidate) => candidate.id === row)?.why
        : REQUEST_PATH_RULE_TEXT[rule as keyof typeof REQUEST_PATH_RULE_TEXT];
    super(
      `The request was not sent: ${why ?? 'its path leaves its route'}.`,
      null,
      'REQUEST_PATH_REFUSED'
    );
    this.rule = rule;
    if (row !== undefined) this.row = row;
  }
}

/**
 * Say whether an error is the refusal of the request path guard, or was caused by one (a function of the ops layer wraps the
 * refusal of a request in an error of its own, and the refusal is found through `originalErrors`).
 * @param {unknown} error the error that a function threw
 * @returns {boolean} true if the refusal is the error or one of the errors that it holds
 */
export function isRequestPathRefusal(error: unknown): boolean {
  const seen = new Set<unknown>();
  const pending: unknown[] = [error];
  while (pending.length > 0) {
    const link = pending.pop();
    if (link instanceof RequestPathRefusedError) return true;
    if (typeof link !== 'object' || link === null || seen.has(link)) continue;
    seen.add(link);
    const { originalErrors } = link as { originalErrors?: unknown };
    if (Array.isArray(originalErrors)) pending.push(...originalErrors);
  }
  return false;
}

/**
 * Refuse a request whose path leaves what the library meant. The one function that every request goes through (the
 * interceptor that `attachRequestPathGuard` registers calls it), and the one that a test that replaces the HTTP layer with a
 * fake calls, so that the fake refuses what the real layer refuses.
 * @param {unknown} url the URL of the request as it will be sent (`getUri` of the request configuration)
 * @throws {RequestPathRefusedError} if the path of the URL leaves its route; nothing has been sent
 */
export function assertRequestPath(url: unknown): void {
  const verdict = checkRequestPath(url);
  if (verdict) throw new RequestPathRefusedError(verdict);
}
