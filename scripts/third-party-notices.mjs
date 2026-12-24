#!/usr/bin/env node
/**
 * Writes THIRD-PARTY-NOTICES.txt: the licence notices of the code of other
 * people that is in what this package ships.
 *
 *   node scripts/third-party-notices.mjs
 *
 * It needs a build, and `npm run build` runs it. The packages are those of the
 * shipped list (scripts/shipped-dependencies.mjs): the ones whose code is in
 * dist/, read from its source maps, not the ones that package.json names, and
 * those whose type declarations are copied into the declaration files.
 * Licence and notice files come from the installed package. Code that is copied
 * into src/ext/ is added from the list below.
 *
 * A package that ships no licence file is listed with what its package.json
 * declares, and named in the output of the run.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  packagesOfBuild,
  packagesOfSources,
  unique,
} from './shipped-dependencies.mjs';

export const FILE = 'THIRD-PARTY-NOTICES.txt';

/** Code copied into this repository: it is in no lockfile. */
export const COPIED = [
  {
    name: 'axios-curlirize',
    version: '1.3.7',
    license: 'MIT',
    source: 'https://github.com/delirius325/axios-curlirize',
    folder: 'src/ext/axios-curlirize',
  },
];

const NOTICE = /^(licen[cs]e|copying|notice|unlicense)([-_.][a-z0-9._-]*)?$/i;
const CODE = /\.([cm]?[jt]s|json|map)$/i;

/** The texts of the licence and notice files at the top of a package folder. */
export function noticeTexts(folder) {
  return readdirSync(folder, { withFileTypes: true })
    .filter((e) => e.isFile() && NOTICE.test(e.name) && !CODE.test(e.name))
    .map((e) => e.name)
    .sort()
    .map((name) =>
      readFileSync(join(folder, name), 'utf8').replace(/\r\n?/g, '\n').trim()
    )
    .filter(Boolean);
}

/** What the package.json of a package says about its licence and origin. */
export function describePackage(manifest) {
  const license =
    typeof manifest.license === 'string'
      ? manifest.license
      : (manifest.license?.type ??
        (manifest.licenses ?? []).map((l) => l.type).join(' OR '));
  const source =
    typeof manifest.repository === 'string'
      ? manifest.repository
      : manifest.repository?.url;
  // A name is what a notice needs; an address is left out.
  const author =
    typeof manifest.author === 'string'
      ? manifest.author.replace(/\s*[<(].*$/, '')
      : manifest.author?.name;
  return { license, source, author };
}

/**
 * The packages whose type declarations are copied into the declaration files:
 * a package that is used for its types only is in no JavaScript, and its text
 * is shipped all the same.
 */
function packagesOfDeclarations(root, folder, lock) {
  return readdirSync(join(root, folder))
    .filter((file) => /\.d\.[cm]?ts\.map$/.test(file))
    .flatMap((file) =>
      packagesOfSources(
        JSON.parse(readFileSync(join(root, folder, file), 'utf8')).sources,
        folder,
        lock
      )
    );
}

/**
 * The third party packages of a build of the package in `root`, with their
 * notices.
 */
export function entriesOfBuild(root, buildFolder, lock) {
  const folders = new Map();
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key.includes('node_modules/') || !entry.version) continue;
    const name =
      entry.name ??
      key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    folders.set(`${name}@${entry.version}`, key);
  }
  return unique([
    ...packagesOfBuild(root, buildFolder, lock),
    ...packagesOfDeclarations(root, buildFolder, lock),
  ])
    .filter((p) => !p.name.startsWith('@rockcarver/'))
    .map((p) => {
      const folder = join(root, folders.get(`${p.name}@${p.version}`));
      const manifest = JSON.parse(
        readFileSync(join(folder, 'package.json'), 'utf8')
      );
      return {
        name: p.name,
        version: p.version,
        ...describePackage(manifest),
        texts: noticeTexts(folder),
      };
    });
}

const byName = (a, b) =>
  a.name.localeCompare(b.name, 'en') ||
  a.version.localeCompare(b.version, 'en', { numeric: true });

/** The notices file of a product. */
export function render(product, entries) {
  const blocks = [...entries]
    .sort(byName)
    .map((e) =>
      [
        '='.repeat(79),
        `${e.name} ${e.version}`,
        `Licence: ${e.license || 'not declared'}`,
        ...(e.source ? [`Source: ${e.source}`] : []),
        '-'.repeat(79),
        '',
        e.texts.length > 0
          ? e.texts.join('\n\n')
          : `The package ships no licence file. Its package.json names the licence ${e.license || '(none)'}${e.author ? ` and the author ${e.author}` : ''}.`,
        '',
      ].join('\n')
    );
  return [
    `THIRD-PARTY NOTICES OF ${product}`,
    '',
    `The built files of ${product} hold code of the ${entries.length} packages below.`,
    'Each is under its own licence. The licence and notice files that a package',
    'ships follow its name.',
    '',
    ...blocks,
  ].join('\n');
}

function main(root) {
  const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const { name, version } = read('package.json');
  const built = entriesOfBuild(root, 'dist', read('package-lock.json'));
  if (built.length === 0) throw new Error('the build lists no package');
  const copied = COPIED.map(({ folder, ...entry }) => {
    const texts = noticeTexts(join(root, folder));
    if (texts.length === 0) throw new Error(`no licence file in ${folder}`);
    return { ...entry, texts };
  });
  const entries = [...built, ...copied];
  writeFileSync(join(root, FILE), render(`${name} ${version}`, entries));
  const without = entries.filter((e) => e.texts.length === 0);
  console.log(
    `${FILE}: ${entries.length} packages, ${without.length} without a licence file${without.map((e) => `\n  ${e.name} ${e.version} (${e.license || 'no licence declared'})`).join('')}`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main(process.cwd());
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
