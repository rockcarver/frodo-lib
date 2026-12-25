import util from 'util';
import Constants from '../../shared/Constants';
import { State } from '../../shared/State';
import { getHostOnlyUrl } from '../../utils/ForgeRockUtils';
import { encodePathName, encodeTargetName } from '../../utils/RequestPathUtils';
import { NoIdObjectSkeletonInterface } from '../ApiTypes';
import { generateEnvApi } from '../BaseApi';

const certificatesURLTemplate = '%s/environment/certificates';
const certificateByIdURLTemplate = '%s/environment/certificates/%s';

const apiVersion = 'protocol=1.0,resource=1.0';
const getApiConfig = () => {
  return {
    apiVersion,
  };
};

/**
 * Certificate object skeleton
 */
export type CertificateResponse = NoIdObjectSkeletonInterface & {
  active: boolean;
  certificate: string;
  expireTime: string;
  id: string;
  issuer: string;
  live: boolean;
  subject: string;
  subjectAlternativeNames: string[];
  validFromTime: string;
};

/**
 * Get all certificates
 * @returns {Promise<CertificateResponse[]>} a promise that resolves to an array of certificate reponse objects
 */
export async function getCertificates({
  state,
}: {
  state: State;
}): Promise<CertificateResponse[]> {
  const urlString = util.format(
    certificatesURLTemplate,
    getHostOnlyUrl(state.getHost())
  );
  const { data } = await generateEnvApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.CertificateReadScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Create certificate
 * @param {Object} params Parameters object.
 * @param {boolean} params.active The active status of the certificate. Set this to true for the certificate to actively be served.
 * @param {string} params.certificate The PEM formatted certificate.
 * @param {string} params.privateKey The private key for the certificate. For security reasons, only insert requests include this field.
 * @param {State} params.state State object.
 * @returns {Promise<CertificateResponse>} a promise that resolves to a certificate response object.
 */
export async function createCertificate({
  active,
  certificate,
  privateKey,
  state,
}: {
  active: boolean;
  certificate: string;
  privateKey: string;
  state: State;
}): Promise<CertificateResponse> {
  const urlString = util.format(
    certificatesURLTemplate,
    getHostOnlyUrl(state.getHost())
  );
  const { data } = await generateEnvApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.CertificateFullScope],
    state,
  }).post(
    urlString,
    { active, certificate, privateKey },
    { withCredentials: true }
  );
  return data;
}

/**
 * Delete certificate by id
 * @param {Object} params Parameters object.
 * @param {string} params.certificateId ID of the certificate resource.
 * @param {State} params.state State object.
 * @returns {Promise<CertificateResponse>} a promise that resolves to a certificate object
 */
export async function deleteCertificate({
  certificateId,
  state,
}: {
  certificateId: string;
  state: State;
}): Promise<CertificateResponse> {
  const urlString = util.format(
    certificateByIdURLTemplate,
    getHostOnlyUrl(state.getHost()),
    encodeTargetName(certificateId)
  );
  const { data } = await generateEnvApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.CertificateFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get certificate by id
 * @param {Object} params Parameters object.
 * @param {string} params.certificateId ID of the certificate resource.
 * @param {State} params.state State object.
 * @returns {Promise<CertificateResponse>} a promise that resolves to a certificate object
 */
export async function getCertificate({
  certificateId,
  state,
}: {
  certificateId: string;
  state: State;
}): Promise<CertificateResponse> {
  const urlString = util.format(
    certificateByIdURLTemplate,
    getHostOnlyUrl(state.getHost()),
    encodePathName(certificateId)
  );
  const { data } = await generateEnvApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.CertificateReadScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Update certificate
 * @param {Object} params Parameters object.
 * @param {string} params.certificateId ID of the certificate resource.
 * @param {boolean} params.active The active status of the certificate. Set this to true for the certificate to actively be served.
 * @param {State} params.state State object.
 * @returns {Promise<CertificateResponse>} a promise that resolves to a certificate response object.
 */
export async function updateCertificate({
  certificateId,
  active,
  state,
}: {
  certificateId: string;
  active: boolean;
  state: State;
}): Promise<CertificateResponse> {
  const urlString = util.format(
    certificateByIdURLTemplate,
    getHostOnlyUrl(state.getHost()),
    encodeTargetName(certificateId)
  );
  const { data } = await generateEnvApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.CertificateFullScope],
    state,
  }).patch(urlString, { active }, { withCredentials: true });
  return data;
}
