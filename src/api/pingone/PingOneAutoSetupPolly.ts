/**
 * The in-process Polly.js helper this spike's recorded test uses, for the
 * same reason `utils/AutoSetupPolly.ts` exists for AM/IDM: Polly is
 * configured once per test file, and that file's HTTP traffic against a
 * real PingOne environment is either recorded (`FRODO_POLLY_MODE=record`)
 * or replayed from the committed recording (anything else), with no
 * network access needed to replay.
 *
 * @remarks
 * This is **not** `utils/AutoSetupPolly.ts` itself, reused as is: that
 * module's top-level record-mode branch unconditionally logs into an AM
 * host (`setDefaultState()` + `getTokens()`) before Polly is even
 * configured — sensible when every recorded test in the codebase is an
 * AM/IDM call, wrong for a PingOne call, which has no AM host and no AM
 * session at all; importing it as is would make a PingOne recording run
 * fail at load time trying to sign in to an AM tenant nobody asked for.
 * Everything else here is the exact same mechanism: the same Polly.js
 * packages (`@pollyjs/core`, `@pollyjs/adapter-node-http`,
 * `@pollyjs/persister-fs`), registered through the same
 * `createFrodoNodeHttpAdapter`, the same `recordingsDir` resolution (found
 * through the `frodo-lib` path segment, so a clone must be named exactly
 * that, same as every other recorded test), the same
 * `defaultMatchRequestsBy`, and the same `filterRecording` secret scrub
 * that every other recorded test in this codebase runs before a recording
 * is written.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import NodeHttpAdapter from '@pollyjs/adapter-node-http';
import { Polly } from '@pollyjs/core';
import FSPersister from '@pollyjs/persister-fs';
import { MODES } from '@pollyjs/utils';
import type { LogLevelDesc } from 'loglevel';
import pollyJest from 'setup-polly-jest';
import { createFrodoNodeHttpAdapter } from '../../utils/FrodoNodeHttpAdapter';
import {
  defaultMatchRequestsBy,
  filterRecording,
  type Recording,
} from '../../utils/PollyUtils';

const { setupPolly } = pollyJest;

Polly.register(createFrodoNodeHttpAdapter(NodeHttpAdapter));
Polly.register(FSPersister);

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Same recordings root as every other recorded test in this codebase.
const recordingsDir = __dirname.replace(
  /^(.*\/frodo-\w{3})(.*)$/gi,
  '$1/src/test/mock-recordings'
);

const mode =
  process.env.FRODO_POLLY_MODE === 'record' ? MODES.RECORD : MODES.REPLAY;
const recordIfMissing = mode === MODES.RECORD;

/**
 * A real value to replace with a fixed placeholder before a recording is
 * written: an environment id, an organization id, or a worker's client id.
 * None of these is a secret (the scrub of secrets and tokens is
 * `filterRecording`'s job, already run by every recording this helper
 * makes), but `_scratch/briefs/p1264/PINGONE/PLAN.md`'s P1-02 item scrubs
 * them anyway, since together they identify one real PingOne organization.
 */
export type PingOneIdentifierScrub = { value: string; placeholder: string };

/** Replaces every occurrence of a real id with its placeholder, in the request URL and the response body (the only two places this spike's own ids appear: none of its calls post a body). */
function obfuscateIdentifiers(
  recording: Recording,
  scrubs: PingOneIdentifierScrub[]
): void {
  const replace = (text: string): string => {
    let result = text;
    for (const { value, placeholder } of scrubs) {
      if (value) result = result.split(value).join(placeholder);
    }
    return result;
  };
  if (typeof recording.request?.url === 'string') {
    recording.request.url = replace(recording.request.url);
  }
  if (typeof recording.response?.content?.text === 'string') {
    recording.response.content.text = replace(recording.response.content.text);
  }
}

/**
 * Sets up Polly for one test file of this spike, exactly as
 * `utils/AutoSetupPolly.ts` does for AM/IDM, minus its AM-login branch (see
 * this file's own remarks).
 * @param {PingOneIdentifierScrub[]} identifierScrubs real id -> placeholder pairs to replace in a recording before it is written. Has no effect outside record mode. A recording run passes the real environment, organization and worker ids it used; a replaying run passes none (it never has the real ids to begin with).
 * @returns the Polly test context `setup-polly-jest` returns (`{ polly }`)
 */
export function autoSetupPollyForPingOne(
  identifierScrubs: PingOneIdentifierScrub[] = []
) {
  const context = setupPolly({
    adapters: ['node-http'],
    mode,
    recordIfMissing,
    flushRequestsOnStop: true,
    logLevel: (process.env.FRODO_POLLY_LOG_LEVEL as LogLevelDesc) || 'warn',
    recordFailedRequests: true,
    persister: 'fs',
    persisterOptions: {
      fs: { recordingsDir },
    },
    matchRequestsBy: defaultMatchRequestsBy(),
  });
  if (mode === MODES.RECORD) {
    beforeEach(() => {
      context.polly.server.any().on('beforePersist', (_req, recording) => {
        // useDefaultHost=false: there is no AM default development host to
        // rewrite a PingOne hostname to, and replay never matches on
        // hostname anyway (defaultMatchRequestsBy) -- the id scrub below is
        // this spike's own stand-in for "which organization".
        filterRecording(recording, false);
        obfuscateIdentifiers(recording, identifierScrubs);
      });
    });
  }
  return context;
}
