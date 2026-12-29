import type { HostSetting, StateInterface } from '../shared/State';

/**
 * The value that a state holds itself for a setting that a saved profile or a login can say about one host: for another
 * host it is what a caller had set before (see `settingsOfHost` on the state). No environment variable counts.
 * @param {StateInterface} held the values of a state
 * @param {HostSetting} name the setting
 * @param {string} host the host that the value is asked for
 * @returns {StateInterface[HostSetting]} the value, undefined if the state holds none
 */
export function settingOfHost<K extends HostSetting>(
  held: StateInterface,
  name: K,
  host: string
): StateInterface[K] {
  const kept = held.settingsOfHost;
  const elsewhere =
    !!kept &&
    kept.host !== host &&
    name in kept.values &&
    held[name] === kept.values[name];
  return (elsewhere ? kept.before[name] : held[name]) as StateInterface[K];
}
