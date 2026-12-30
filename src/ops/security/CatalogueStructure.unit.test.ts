import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUNDLED_CHECKS,
  NEWEST_VERSION,
} from '../../test/utils/SecurityCatalogueKit';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import { resolveSecurityDocumentation } from './Documentation';
import { securityFamilyLabel } from './Family';
import {
  securityMitigationEntries,
  securityMitigationListProblems,
} from './Levels';
import type { SecurityCheck } from './SecurityTypes';
import { securityVersionAtLeast } from './Version';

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
) as {
  version: string;
  minimumVersions: { lib: string };
  history: { version: string; checks: number }[];
  checks: number;
  files: Record<string, string>;
};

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

  it('holds the mitigation of every bundled check file as a list of levels, never as a single object', () => {
    expect(checkFiles.length).toBeGreaterThan(0);
    for (const name of checkFiles) {
      const { mitigation } = JSON.parse(
        readFileSync(join(directory, name), 'utf8')
      ) as { mitigation: unknown };
      // the file itself, before the loader has read it
      expect({ file: name, isList: Array.isArray(mitigation) }).toEqual({
        file: name,
        isList: true,
      });
      const entries = securityMitigationEntries(mitigation);
      expect({ file: name, readable: entries !== undefined }).toEqual({
        file: name,
        readable: true,
      });
      expect(securityMitigationListProblems(entries ?? [])).toEqual([]);
    }
    // and the loaded checks hold the lists as their files do
    for (const check of BUILTIN_SECURITY_CATALOGUE.checks)
      expect(Array.isArray(check.mitigation)).toBe(true);
  });

  it('resolves every bundled guide to a readable offline URL', () => {
    const references = new Set(
      fileChecks.flatMap((check) => [
        ...(check.guide ?? []),
        ...check.mitigation.flatMap((entry) => entry.manual?.docs ?? []),
      ])
    );
    for (const reference of references) {
      expect(resolveSecurityDocumentation(reference)).toMatchObject({
        reference,
        title: expect.stringMatching(/\S/),
        // the documentation, and the article of a vendor advisory
        url: expect.stringMatching(
          /^https:\/\/(?:docs\.pingidentity\.com\/.+\.html(?:#.+)?|support\.pingidentity\.com\/s\/article\/[A-Za-z0-9-]+)$/
        ),
      });
    }
    expect(resolveSecurityDocumentation('acme:internal-guide')).toEqual({
      reference: 'acme:internal-guide',
    });
  });

  it('gives no menu route in a bundled check and lists documentation for every mitigation', () => {
    const mitigations = fileChecks.flatMap((check) =>
      check.mitigation.map((entry) => ({ check: check.id, entry }))
    );
    // a guard against a loop that checks nothing
    expect(mitigations.length).toBeGreaterThanOrEqual(fileChecks.length);
    for (const { check, entry } of mitigations) {
      // menus change: the summary names the setting and the documentation shows where it is; a customer layer may
      // give a route of its own
      expect({ check, console: entry.manual?.console }).toEqual({ check });
      expect({ check, summary: entry.summary }).toEqual({
        check,
        summary: expect.not.stringMatching(/ > |<[a-z-]+>|Edit Details/),
      });
      expect({ check, docs: entry.manual?.docs?.length ?? 0 }).not.toEqual({
        check,
        docs: 0,
      });
      if (entry.manual?.rest !== undefined)
        expect(entry.manual.rest).toMatch(/^(?:GET|POST|PUT|PATCH|DELETE) \S/);
    }
  });

  it('lists each page of the documentation of a check once', () => {
    for (const check of BUILTIN_SECURITY_CATALOGUE.checks) {
      const urls = (check.documentation ?? []).map((guide) => guide.url);
      expect({ check: check.id, urls }).toEqual({
        check: check.id,
        urls: [...new Set(urls)],
      });
    }
  });

  it('names catalogued families without losing their codes', () => {
    expect(securityFamilyLabel('ATH')).toBe('Authentication (ATH)');
    expect(securityFamilyLabel('OA2')).toBe('OAuth 2.0 / OpenID Connect (OA2)');
    expect(securityFamilyLabel('XAT')).toBe('Custom (XAT)');
  });

  it('states in the manifest the version of the catalogue, its history and the newest version a check asks for', () => {
    const last = manifest.history[manifest.history.length - 1];
    expect(last).toMatchObject({
      version: manifest.version,
      checks: fileChecks.length,
    });
    // the name that a scan reports is the same date with hyphens
    expect(BUILTIN_SECURITY_CATALOGUE.catalogue).toBe(
      manifest.version.replaceAll('.', '-')
    );
    expect(manifest.minimumVersions.lib).toBe(NEWEST_VERSION);
    // no check asks for more than the manifest says, and one asks for exactly that
    expect(
      fileChecks.every((check) =>
        securityVersionAtLeast(NEWEST_VERSION, check.requires.lib)
      )
    ).toBe(true);
    expect(
      fileChecks.some((check) => check.requires.lib === NEWEST_VERSION)
    ).toBe(true);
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

  it('hashes every file that the manifest lists, the catalogue file and the data files next to the checks included', () => {
    const listed = Object.keys(manifest.files);
    expect(listed).toContain('catalogue.json');
    expect(listed.length).toBeGreaterThan(checkFiles.length);
    for (const [name, hash] of Object.entries(manifest.files))
      expect({ name, hash }).toEqual({
        name,
        hash: createHash('sha256')
          .update(readFileSync(join(__dirname, 'catalogue', name)))
          .digest('hex'),
      });
  });
});
