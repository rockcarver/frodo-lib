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
import type { SecurityCheck, SecurityManualMitigation } from './SecurityTypes';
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

/**
 * The rule for the manual route of a bundled check (SPEC-security.md, the
 * paragraph on `describe`): `console` is ONE breadcrumb of the names that the
 * console shows (menus, tabs, fields), joined by " > ", and the object that the
 * reader picked is a placeholder in angle brackets; `rest` starts with an HTTP
 * method. What the reader must DO is the summary's business, never the route's.
 *
 * A part is refused unless it starts with a capital letter (a console name) or
 * is a placeholder: that refuses a lowercase stand-in such as `journey` and a
 * fragment of a sentence such as `the path to Success` in one rule. `;`, `(`
 * and `)` are refused anywhere, because they join two routes or explain one,
 * and so are a few words that start the tail of a fragment (`the`, `its`,
 * `for`) and that no console name uses. Custom layers are not held to this.
 */
const CONSOLE_PART = /^(?:[A-Z](?:[^;()<>]*[^;()<>\s])?|<[a-z]+(?:-[a-z]+)*>)$/;
const FRAGMENT_WORD = /(?:^|\s)(?:the|its|for)(?:\s|$)/;
const REST_ROUTE = /^(?:GET|POST|PUT|PATCH|DELETE) \S/;

const routeProblems = (manual: SecurityManualMitigation): string[] => {
  const problems: string[] = [];
  if (manual.console !== undefined) {
    if (typeof manual.console !== 'string')
      problems.push('console is not one string');
    else
      for (const part of manual.console.split(' > ')) {
        if (!CONSOLE_PART.test(part))
          problems.push(
            `console part "${part}" is neither a capitalised console name nor a <placeholder>: ${manual.console}`
          );
        else if (FRAGMENT_WORD.test(part))
          problems.push(
            `console part "${part}" reads as a sentence fragment: ${manual.console}`
          );
      }
  }
  if (manual.rest !== undefined && !REST_ROUTE.test(String(manual.rest)))
    problems.push(`rest does not start with an HTTP method: ${manual.rest}`);
  return problems;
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
        url: expect.stringMatching(
          /^https:\/\/docs\.pingidentity\.com\/.+\.html(?:#.+)?$/
        ),
      });
    }
    expect(resolveSecurityDocumentation('acme:internal-guide')).toEqual({
      reference: 'acme:internal-guide',
    });
  });

  it('writes the console route of every bundled check as one breadcrumb and its REST route with a method', () => {
    const routes = fileChecks.flatMap((check) =>
      check.mitigation.map((entry) => ({
        check: check.id,
        level: entry.level,
        manual: entry.manual,
      }))
    );
    expect(routes.filter((route) => route.manual?.console).length).toBe(
      fileChecks.length
    );
    for (const { check, level, manual } of routes)
      expect({ check, level, problems: routeProblems(manual ?? {}) }).toEqual({
        check,
        level,
        problems: [],
      });
  });

  it('refuses a route that is a sentence, two routes, a lowercase stand-in or a REST route without a method', () => {
    const accepted = [
      { console: 'Journeys > <journey>' },
      {
        console: 'Journeys > <journey> > Edit Details > More > Inner tree only',
      },
      { console: 'Applications > <client> > Sign-in URLs' },
      { console: 'Realm > Authentication > Settings > Security > Key alias' },
      { console: 'Security > Password Policy' },
      {
        rest: 'GET /am/json/realms/root/realms/alpha/realm-config/authentication',
      },
    ];
    for (const manual of accepted)
      expect({ manual, problems: routeProblems(manual) }).toEqual({
        manual,
        problems: [],
      });
    const refused = [
      // two routes in one string, and a place on the canvas
      'Journeys > journey > the path to Success; Edit Details > More for the inner tree only and no session options',
      // an explanation in parentheses
      'Journeys > <journey> > Edit Details > More (inner tree only, no session, enabled)',
      // the picked object as a word that looks like a menu name
      'Journeys > journey > Edit Details > More > Inner tree only',
      'Applications > client > Advanced > Grant types',
      // a fragment of a sentence as the last part, or inside a part
      'Journeys > <journey> > the custom node on the path to Success',
      'Journeys > <journey> > the gate node > its outcomes',
      'Journeys > <journey> > Edit Details > More for the inner tree only',
      // an empty part and a stray separator
      'Journeys >  > Edit Details',
      'Journeys > <journey> >',
      'Journeys >> Edit Details',
    ].map((value) => ({ console: value }));
    for (const manual of [
      ...refused,
      // the route stays one string: a list is not read by a command that prints one
      { console: ['Journeys', '<journey>'] as unknown as string },
      { rest: '/am/json/realms/root/realms/alpha/realm-config/authentication' },
      { rest: 'GET' },
      { rest: 'the authentication settings of the realm' },
    ])
      expect({
        manual,
        refused: routeProblems(manual).length > 0,
      }).toEqual({ manual, refused: true });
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
