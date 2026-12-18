/**
 * Run tests
 *
 *        npm run test:only McpVocabulary.source
 *
 * The source text of every module of src/mcp that is not a test, comments included, says nothing about skills: a capability is
 * an entry of the library's catalog, and a skill is only an agent skill. The scanner and its allow list are in
 * src/test/utils/McpVocabulary.ts; the other surfaces (tools, answers, notes) are scanned by McpVocabulary.unit.test.ts. Unit
 * test: it reads the sources, no recordings, no tenant.
 */
import fs from 'node:fs';
import path from 'node:path';
import { findSkillWording } from '../test/utils/McpVocabulary';

describe('the source of the module', () => {
  const folder = path.join(process.cwd(), 'src', 'mcp');
  const sources = fs
    .readdirSync(folder)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .sort();

  test('there are sources to read', () => {
    expect(sources).toEqual(
      expect.arrayContaining([
        'CapabilityMetadata.ts',
        'ToolManifest.ts',
        'ToolRuntime.ts',
      ])
    );
  });

  test.each(sources)(
    '%s says nothing about skills, in code or in comments',
    (name) => {
      const lines = fs
        .readFileSync(path.join(folder, name), 'utf8')
        .split('\n');
      const found = lines.flatMap((line, index) =>
        findSkillWording(line).map((place) => `${name}:${index + 1}: ${place}`)
      );
      expect(found).toEqual([]);
    }
  );
});
