/**
 * Run tests
 *
 *        npm run test:only ScriptTypeApi.engineConfiguration
 */
import { jest } from '@jest/globals';

const put = jest.fn(async (_url: string, _data: unknown, _config: unknown) => ({
  data: {},
}));

const actual = await import('./BaseApi');
jest.unstable_mockModule('./BaseApi', () => ({
  ...actual,
  generateAmApi: () => ({ put }),
}));

const { putScriptingEngineConfiguration } = await import('./ScriptTypeApi');
const { default: StateImpl } = await import('../shared/State');

test('the update sends no metadata that AM refuses, and leaves the object alone', async () => {
  const configuration = {
    _id: 'engineConfiguration',
    _rev: '1',
    _type: { _id: 'engineConfiguration' },
    whiteList: ['java.lang.String'],
  } as any;
  const original = structuredClone(configuration);

  await putScriptingEngineConfiguration({
    scriptTypeId: 'T',
    engineConfigurationData: configuration,
    state: StateImpl({ host: 'https://am.example.com/am' }),
  });

  expect(put.mock.calls[0][1]).toEqual({
    _id: 'engineConfiguration',
    whiteList: ['java.lang.String'],
  });
  expect(configuration).toEqual(original);
});
