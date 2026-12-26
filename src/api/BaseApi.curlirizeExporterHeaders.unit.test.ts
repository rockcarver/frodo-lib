/**
 * Run tests
 *
 *        npm run test:only BaseApi.curlirizeExporterHeaders
 *
 * The headers of a log exporter travel in the body of a request, under names
 * that the exporter's receiver chooses, so no list of names knows them. A
 * header of an exporter is a credential by its place: the curl output and the
 * view of a failed request keep its name and replace its value.
 *
 * No network and no recordings: a stub adapter. All values are made-up
 * sentinels.
 */
import { AxiosError, AxiosHeaders } from 'axios';
import StateImpl, { State } from '../shared/State';
import { generateReleaseApi } from './BaseApi';

const BASE_URL = 'http://exporters.example.test';
const PATH = '/environment/telemetry/otlp/my-exporter';
const TEAM = 'sentinel-team-value-4f9a2c71d8';
const KEY = 'sentinel-key-value-9b31c6e07a';
const PASSWORD = 'sentinel-url-password-77aa';

const exporter = () => ({
  id: 'my-exporter',
  endpoint: `https://collector:${PASSWORD}@collector.example.test/v1/logs`,
  sources: ['am-access'],
  headers: {
    'x-honeycomb-team': TEAM,
    'DD-API-KEY': KEY,
    Authorization: `Bearer ${KEY}`,
    'x-team-reference': '&{esv.team.header}',
    'x-empty': '',
  },
});

function outputOf(): { state: State; lines: string[]; errors: string[] } {
  const state = StateImpl({});
  const lines: string[] = [];
  const errors: string[] = [];
  state.setCurlirize(true);
  state.setCurlirizeHandler((message) => lines.push(message));
  state.setPrintHandler((message) => errors.push(JSON.stringify(message)));
  return { state, lines, errors };
}

/** Sends the body and answers it with a refusal that repeats a header value. */
async function refused(state: State, body: unknown): Promise<AxiosError> {
  const request = generateReleaseApi({
    baseUrl: BASE_URL,
    state,
    requestOverride: {
      adapter: async (config: any) => {
        throw new AxiosError(
          'Request failed with status code 400',
          'ERR_BAD_REQUEST',
          config,
          undefined,
          {
            status: 400,
            statusText: 'Bad Request',
            headers: new AxiosHeaders(),
            config,
            data: { message: `the header value '${TEAM}' is not accepted` },
          }
        );
      },
    },
  });
  try {
    await request.put(PATH, body);
  } catch (error) {
    return error as AxiosError;
  }
  throw new Error('the request was not refused');
}

describe('curl output and error views of a request that holds exporter headers', () => {
  test('the names stay and no value is written', async () => {
    const { state, lines, errors } = outputOf();

    const error = await refused(state, exporter());

    const command = lines.join('\n');
    expect(command).toContain('"x-honeycomb-team":"<redacted>"');
    expect(command).toContain('"DD-API-KEY":"<redacted>"');
    expect(command).toContain('"Authorization":"<redacted>"');
    expect(command).toContain('"x-team-reference":"&{esv.team.header}"');
    expect(command).toContain('"x-empty":""');
    expect(command).toContain('"sources":["am-access"]');
    expect(command).toContain('@collector.example.test/v1/logs');
    for (const text of [command, errors.join('\n'), JSON.stringify(error)]) {
      expect(text).not.toContain(TEAM);
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(PASSWORD);
    }
  });

  test('a list of exporters is read the same way', async () => {
    const { state, lines } = outputOf();

    await refused(state, { otlp: [exporter()], splunk: [] });

    expect(lines.join('\n')).not.toContain(TEAM);
  });

  test('headers that stand beside no endpoint are written as they are', async () => {
    const { state, lines } = outputOf();
    const body = { headers: { 'x-honeycomb-team': TEAM } };

    await refused(state, body);

    expect(lines.join('\n')).toContain(`--data '${JSON.stringify(body)}'`);
  });

  test('the switch that shows secrets shows them', async () => {
    const { state, lines } = outputOf();
    state.setCurlirizeSecrets(true);

    await refused(state, exporter());

    expect(lines.join('\n')).toContain(TEAM);
  });
});
