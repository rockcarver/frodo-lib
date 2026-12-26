import type { SecurityProfile } from '../../SecurityTypes';
import nist from './nist.json' with { type: 'json' };
import pqcStrict from './pqc-strict.json' with { type: 'json' };

/** The bundled profiles, the default first. */
export const BUILTIN_PROFILE_DOCUMENTS = [
  nist,
  pqcStrict,
] as unknown as SecurityProfile[];
