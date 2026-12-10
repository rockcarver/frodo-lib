import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_CHECKS } from '../../test/utils/SecurityCatalogueKit';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import { resolveSecurityDocumentation } from './Documentation';
import { securityFamilyLabel } from './Family';
import type { SecurityCheck } from './SecurityTypes';

const __dirname = dirname(fileURLToPath(import.meta.url));
const directory = join(__dirname, 'catalogue/checks');
const checkFiles = (readdirSync(directory, { recursive: true }) as string[])
  .filter((name) => name.endsWith('.json'))
  .sort();
const fileChecks = checkFiles.map((name) =>
  JSON.parse(readFileSync(join(directory, name), 'utf8'))
) as SecurityCheck[];

const manifest = JSON.parse(
  readFileSync(join(__dirname, 'catalogue/manifest.json'), 'utf8')
) as { checks: number; files: Record<string, string> };

describe('bundled per-check catalogue structure', () => {
  it('indexes every check file exactly once and preserves its data', () => {
    expect(BUILTIN_SECURITY_CATALOGUE.checks).toHaveLength(BUNDLED_CHECKS);
    expect(checkFiles).toHaveLength(BUNDLED_CHECKS);
    const byId = (checks: SecurityCheck[]) =>
      [...checks].sort((left, right) => left.id.localeCompare(right.id));
    expect(byId(BUILTIN_SECURITY_CATALOGUE.checks)).toEqual(byId(fileChecks));
    expect(new Set(fileChecks.map((check) => check.id)).size).toBe(
      fileChecks.length
    );
    for (const check of fileChecks) {
      expect(check.name).toMatch(/\S/);
      expect(check.explanation).toMatch(/\S/);
      expect(check.riskRationale).toMatch(/\S/);
    }
    expect(manifest.checks).toBe(fileChecks.length);
  });

  it('resolves every bundled guide to a readable offline URL', () => {
    const references = new Set(
      fileChecks.flatMap((check) => [
        ...(check.guide ?? []),
        ...(check.mitigation.manual?.docs ?? []),
      ])
    );
    for (const reference of references) {
      expect(resolveSecurityDocumentation(reference)).toMatchObject({
        reference,
        title: expect.stringMatching(/\S/),
        url: expect.stringMatching(
          /^https:\/\/docs\.pingidentity\.com\/.+\.html(?:#.+)?$/
        ),
      });
    }
    expect(resolveSecurityDocumentation('acme:internal-guide')).toEqual({
      reference: 'acme:internal-guide',
    });
  });

  it('names catalogued families without losing their codes', () => {
    expect(securityFamilyLabel('ATH')).toBe('Authentication (ATH)');
    expect(securityFamilyLabel('OA2')).toBe('OAuth 2.0 / OpenID Connect (OA2)');
    expect(securityFamilyLabel('XAT')).toBe('Custom (XAT)');
  });

  it('hashes every indexed check file in the manifest', () => {
    for (const name of checkFiles) {
      const relative = `checks/${name}`;
      expect(manifest.files[relative]).toBe(
        createHash('sha256')
          .update(readFileSync(join(directory, name)))
          .digest('hex')
      );
      const fileCheck = JSON.parse(
        readFileSync(join(directory, name), 'utf8')
      ) as SecurityCheck;
      expect(
        BUILTIN_SECURITY_CATALOGUE.checks.find(
          (check) => check.id === fileCheck.id
        )
      ).toEqual(fileCheck);
    }
    expect(
      Object.keys(manifest.files).filter((name) => name.startsWith('checks/'))
    ).toHaveLength(checkFiles.length);
  });
});
