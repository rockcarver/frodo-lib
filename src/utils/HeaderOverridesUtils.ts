/**
 * The header overrides of a state, for the code that saves them or merges saved ones into them. A module of its own,
 * with no import of ops code, so that the ops modules that need it do not import each other for it.
 */
import type { State } from '../shared/State';

/** One of the two maps of header overrides of a connection. */
export type HeaderOverridesKind = 'authentication' | 'configuration';

/**
 * The header overrides that were set on a state, by a caller or from a saved profile. The getters of the state merge
 * the environment variables for header overrides over them: what a variable gives is for the requests of this process,
 * and is never part of a saved profile.
 * @param {State} state State object
 * @param {HeaderOverridesKind} kind which of the two maps
 * @returns {Record<string, string>} a copy of the map
 */
export function headerOverridesSetOn(
  state: State,
  kind: HeaderOverridesKind
): Record<string, string> {
  const { authenticationHeaderOverrides, configurationHeaderOverrides } =
    state.getState();
  return (
    (kind === 'authentication'
      ? authenticationHeaderOverrides
      : configurationHeaderOverrides) ?? {}
  );
}
