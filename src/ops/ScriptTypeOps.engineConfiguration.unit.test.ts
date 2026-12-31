/**
 * Run tests
 *
 *        npm run test:only ScriptTypeOps.engineConfiguration
 */
import { jest } from '@jest/globals';

const getScriptingEngineConfiguration = jest.fn<(args: any) => Promise<any>>();
const putScriptingEngineConfiguration = jest.fn<(args: any) => Promise<any>>();

const actual = await import('../api/ScriptTypeApi');
jest.unstable_mockModule('../api/ScriptTypeApi', () => ({
  ...actual,
  getScriptingEngineConfiguration,
  putScriptingEngineConfiguration,
}));

const { default: ScriptTypeOps } = await import('./ScriptTypeOps');
const { default: StateImpl } = await import('../shared/State');

const scriptType = ScriptTypeOps(StateImpl({}));
const configuration = { whiteList: ['java.lang.String'] } as any;

describe('ScriptTypeOps engine configuration', () => {
  test('reads and writes the configuration of the script type', async () => {
    getScriptingEngineConfiguration.mockResolvedValueOnce(configuration);
    putScriptingEngineConfiguration.mockResolvedValueOnce(configuration);

    await expect(
      scriptType.readScriptingEngineConfiguration('T')
    ).resolves.toBe(configuration);
    await scriptType.updateScriptingEngineConfiguration('T', configuration);

    expect(putScriptingEngineConfiguration).toHaveBeenCalledWith(
      expect.objectContaining({
        scriptTypeId: 'T',
        engineConfigurationData: configuration,
      })
    );
  });

  test('names the script type in a failure', async () => {
    getScriptingEngineConfiguration.mockRejectedValueOnce(new Error('403'));
    putScriptingEngineConfiguration.mockRejectedValueOnce(new Error('403'));

    await expect(
      scriptType.readScriptingEngineConfiguration('T')
    ).rejects.toThrow('Error reading the script engine configuration of T');
    await expect(
      scriptType.updateScriptingEngineConfiguration('T', configuration)
    ).rejects.toThrow('Error updating the script engine configuration of T');
  });
});
