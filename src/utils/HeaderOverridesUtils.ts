/**
 * The header overrides of a state: what a caller set, and over it what the saved connection profile of the host holds.
 * A module of its own, with no import of ops code, so that the state and the ops modules can use it.
 */
import type { State } from '../shared/State';
import { cloneDeep, mergeDeep } from './JsonUtils';

/** One of the two maps of header overrides of a connection. */
export type HeaderOverridesKind = 'authentication' | 'configuration';

/** The header overrides of a saved connection profile as a state holds them: they are of one host only. */
export type HeaderOverridesOfProfile = {
  host: string;
  overrides: Record<string, string>;
};

/**
 * One map as a state holds it for a host, without what the environment gives: the headers of the saved profile count
 * for the host that they were loaded for, and win over those that a caller set.
 * @param {Record<string, string>} set what a caller set
 * @param {HeaderOverridesOfProfile} ofProfile what a saved profile holds, if one was loaded
 * @param {string} host the host that the state names
 * @returns {Record<string, string>} the map; the object of the caller when no profile header counts, else a new one
 */
export function heldHeaderOverrides(
  set: Record<string, string>,
  ofProfile: HeaderOverridesOfProfile | undefined,
  host: string
): Record<string, string> {
  if (!ofProfile || ofProfile.host !== host) return set;
  return mergeDeep(cloneDeep(set ?? {}), ofProfile.overrides);
}

/**
 * The header overrides that a save of the profile of the host is to keep: those that a caller set on the state, and
 * those of the saved profile of that host. The getters of the state merge the environment variables for header
 * overrides over them: what a variable gives is for the requests of this process, and is never part of a saved
 * profile.
 * @param {State} state State object
 * @param {HeaderOverridesKind} kind which of the two maps
 * @returns {Record<string, string>} a copy of the map
 */
export function headerOverridesSetOn(
  state: State,
  kind: HeaderOverridesKind
): Record<string, string> {
  const held = state.getState();
  return {
    ...heldHeaderOverrides(
      held[`${kind}HeaderOverrides`],
      held[`${kind}HeaderOverridesOfProfile`],
      state.getHost()
    ),
  };
}
