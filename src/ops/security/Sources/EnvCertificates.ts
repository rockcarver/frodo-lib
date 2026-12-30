import type { State } from '../../../shared/State';
import type { readCertificates } from '../../cloud/EnvCertificatesOps';
import { readCertificates as readAll } from '../../cloud/EnvCertificatesOps';
import { FrodoError } from '../../FrodoError';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { securityOwnMember } from '../Safety';
import { securityReadFailure } from './Cause';

/** The sentence that lists the source as not applicable on any other deployment. */
export const ENV_CERTIFICATES_CLOUD_ONLY =
  'Environment certificates are read on a Cloud deployment only';

/** How many days before its expiry a certificate is in the bucket `within30Days`. */
const EXPIRING_DAYS = 30;
/** The most certificates that the source reads: a list that is cut would read as a list without the one that matters. */
const MAX_CERTIFICATES = 1000;
/** The longest text of a certificate (its id, subject, issuer) that the source reads. */
const MAX_TEXT = 4096;

const READ_ERROR = 'Error reading security environment certificates';

/**
 * What the source derives of one certificate of a Cloud Environment. The
 * platform answers the metadata of a certificate and never the certificate, so
 * its key cannot be judged. `validity` is a bucket and never a number of days,
 * so that a finding changes when the bucket does and not every day.
 */
export interface SecurityEnvCertificate {
  /** The id that the platform gives the certificate. */
  _id: string;
  subject: string;
  issuer: string;
  expireTime: string;
  validity: 'expired' | 'within30Days' | 'later';
  active: boolean;
  live: boolean;
}

/** A reason that the answer cannot be used, which is a sentence that names no value. */
class CertificateProblem extends Error {}

const refuse = (reason: string): never => {
  throw new CertificateProblem(reason);
};

function deriveCertificate(
  entry: unknown,
  position: number,
  now: number
): SecurityEnvCertificate {
  const at = `certificate ${position}`;
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
    refuse(`${at} is not an object`);
  const text = (member: string, required: boolean): string => {
    const value = securityOwnMember(entry, member) ?? (required ? null : '');
    if (
      typeof value !== 'string' ||
      (required && value === '') ||
      value.length > MAX_TEXT
    )
      refuse(`${at} has no usable ${member}`);
    return value as string;
  };
  const flag = (member: string): boolean => {
    const value = securityOwnMember(entry, member);
    if (typeof value !== 'boolean') refuse(`${at} has no usable ${member}`);
    return value as boolean;
  };
  const expireTime = text('expireTime', true);
  const expires = Date.parse(expireTime);
  if (Number.isNaN(expires)) refuse(`${at} has no usable expireTime`);
  return {
    _id: text('id', true),
    subject: text('subject', false),
    issuer: text('issuer', false),
    expireTime,
    validity:
      expires <= now
        ? 'expired'
        : expires <= now + EXPIRING_DAYS * 24 * 60 * 60 * 1000
          ? 'within30Days'
          : 'later',
    active: flag('active'),
    live: flag('live'),
  };
}

/**
 * One record for each certificate of the answer. The answer is data from a
 * tenant, so it is copied once and read through its own members only; an answer
 * that is not a list of certificates with an id, an expiry and the two flags is
 * refused with a fixed text, and no certificate is ever skipped.
 *
 * @internal
 * @param answer - The answer of a read of the certificates.
 * @param now - The time that the expiry is judged at.
 * @returns The records, in the order of the answer.
 * @throws FrodoError if the answer cannot be read as certificates.
 */
export function deriveEnvCertificates(
  answer: unknown,
  now: Date
): SecurityEnvCertificate[] {
  try {
    const copy: unknown = structuredClone(answer);
    if (!Array.isArray(copy)) refuse('the answer is not a list');
    const list = copy as unknown[];
    if (list.length > MAX_CERTIFICATES)
      refuse(`the answer has more than ${MAX_CERTIFICATES} certificates`);
    return Array.from({ length: list.length }, (_, index) =>
      deriveCertificate(list[index], index + 1, now.getTime())
    );
  } catch (error) {
    throw new FrodoError(
      error instanceof CertificateProblem
        ? `${READ_ERROR}: ${error.message}`
        : `${READ_ERROR}: the answer cannot be read`
    );
  }
}

/**
 * The certificates of a Cloud Environment as the security source reads them.
 * On another deployment the source is not applicable, and the deployment is
 * asked first, before any request. A read that fails, a refusal and a
 * credential without the scope of the certificates included, is an unreadable
 * source.
 *
 * @internal
 * @param options - The state of the scan and the time that the expiry is judged at, now when it is left out.
 * @param reader - The read of the certificates, replaced in tests.
 * @returns One derived record for each certificate.
 * @throws SecuritySourceNotApplicableError on a deployment other than Cloud.
 * @throws FrodoError if the certificates cannot be read.
 */
export async function readEnvCertificatesSecuritySource(
  { state, now = new Date() }: { state: State; now?: Date },
  reader: typeof readCertificates = readAll
): Promise<SecurityEnvCertificate[]> {
  if ((state.getDeploymentType() || 'cloud') !== 'cloud')
    throw new SecuritySourceNotApplicableError(ENV_CERTIFICATES_CLOUD_ONLY);
  let answer: unknown;
  try {
    answer = await reader({ state });
  } catch (error) {
    throw securityReadFailure(READ_ERROR, error);
  }
  return deriveEnvCertificates(answer, now);
}
