import { defineConfig } from 'tsdown';

const devDeps = [
  '@jest/globals',
  '@types/fs-extra',
  '@types/jest',
  '@types/lodash',
  '@types/mock-fs',
  '@types/node',
  '@types/properties-reader',
  '@types/uuid',
  '@typescript-eslint/eslint-plugin',
  '@typescript-eslint/parser',
  'copyfiles',
  'del',
  'eslint',
  'eslint-config-prettier',
  'eslint-plugin-import',
  'eslint-plugin-jest',
  'eslint-plugin-prettier',
  'eslint-plugin-simple-import-sort',
  'jest',
  'jest-jasmine2',
  'map-stream',
  'mock-fs',
  'prettier',
  'rimraf',
  'setup-polly-jest',
  'ts-jest',
  'tsup',
  'typedoc',
  'typedoc-plugin-missing-exports',
  'typescript',
];

// Record and replay of HTTP traffic is not part of the published build: these are
// loaded from node_modules, and only by a process that sets FRODO_MOCK (see
// src/utils/SetupPollyForFrodoLib.ts).
const recordReplayPackages = [
  '@pollyjs/adapter-node-http',
  '@pollyjs/core',
  '@pollyjs/persister-fs',
];

// The declarations of axios-retry add 'axios-retry' to the request config of
// 'axios' with a `declare module 'axios'` block. axios is bundled into our
// declarations, and rolldown-plugin-dts 0.31.3 and later refuses such a block.
// The block still counts for a program that has axios itself, so it is hidden
// from the plugin under a name that resolves to nothing and put back.
const HIDDEN = 'virtual:axios';
const keepAxiosRetryAugmentation = {
  name: 'keep-axios-retry-augmentation',
  transform: {
    order: 'pre' as const,
    handler: (code: string, id: string) =>
      /[\\/]axios-retry[\\/].*\.d\.ts$/.test(id)
        ? {
            code: code.replaceAll(
              "declare module 'axios'",
              `declare module '${HIDDEN}'`
            ),
            map: null,
          }
        : null,
  },
  renderChunk: {
    order: 'post' as const,
    handler: (code: string) =>
      code.includes(HIDDEN)
        ? { code: code.replaceAll(HIDDEN, 'axios'), map: null }
        : null,
  },
};

const baseConfig = {
  entry: ['src/index.ts'],
  target: 'es2022',
  dts: { resolver: "oxc" },
  plugins: [keepAxiosRetryAugmentation],
  sourcemap: true,
  clean: true,
  platform: 'node',
  fixedExtension: false, // one ES module build: dist/index.mjs and dist/index.d.mts
  define: {
    __LIB_BUILD_TIMESTAMP__: JSON.stringify(new Date().toISOString()),
  },
  deps: {
    neverBundle: [...devDeps, ...recordReplayPackages],
    onlyBundle: false,
  },
  // One JavaScript file. A dynamic import() inside the library (record and replay
  // of HTTP traffic, see src/api/BaseApi.ts) would otherwise become a second file
  // of dist/, and https://github.com/rockcarver/frodo-lib/blob/main/decisions/0020-frodo-lib-ships-one-es-module-build-that-commonjs-programs-can-require.md
  // (one ES module build) ships exactly one: the imported module stays in
  // dist/index.mjs, evaluated when the import() runs and not when the file loads.
  // The source map keeps the line and column mapping and embeds no source text: the text was about half of the
  // published package, and a stack trace names the file, line and column without it.
  outputOptions: { codeSplitting: false, sourcemapExcludeSources: true },
  // Silence the INEFFECTIVE_DYNAMIC_IMPORT warning: FrodoLib.ts is both
  // statically imported (index.ts, mcp/*) and dynamically imported
  // (SecretsOps.ts). That split is intentional (the lazy SecretsOps import
  // breaks the SecretsOps<->FrodoLib cycle), and in a single-entry bundle
  // the warning's suggestion (move to another chunk) doesn't apply anyway.
  inputOptions: {
    onwarn: (warning, warn) => {
      if (warning.code === 'INEFFECTIVE_DYNAMIC_IMPORT') return;
      warn(warning);
    },
  },
};

// One ES module build. A CommonJS program loads it with require() (Node.js 22.12
// or later); scripts/postbuild-dist.cjs adds dist/index.d.cts and hardens the
// one createRequire line. See decisions/0020-frodo-lib-ships-one-es-module-build-that-commonjs-programs-can-require.md
const esmConfig = {
  ...baseConfig,
  format: 'esm',
};

export default [esmConfig];
