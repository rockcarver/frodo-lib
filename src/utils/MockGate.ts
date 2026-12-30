/**
 * The set-up of record and replay, for a request that does not go through axios.
 * `BaseApi` puts it here when FRODO_MOCK is set; awaiting `ready` rejects with
 * the refusal when record and replay cannot be set up.
 */
export const mockGate: { ready?: Promise<void> } = {};
