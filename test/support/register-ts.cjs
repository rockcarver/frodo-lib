/**
 * Lets a plain `node` child process load the TypeScript sources: every `.ts`
 * file is transpiled to CommonJS when it is required. Used by the tests that
 * start several real processes (see `src/ops/TokenCacheOps.concurrency.test.ts`),
 * which cannot run inside the test runner's own module loader.
 *
 * Transpiling the whole library takes seconds in each process, many times that
 * when a small machine starts several at once. With `FRODO_TEST_TS_CACHE` set to
 * a directory, the output is kept there and the next process reads it instead.
 */
const { createHash } = require('crypto');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const cacheDir = process.env.FRODO_TEST_TS_CACHE;

function transpile(source, filename) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
    fileName: filename,
  });
  return outputText;
}

require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  if (!cacheDir) {
    module._compile(transpile(source, filename), filename);
    return;
  }
  const key = createHash('sha256')
    .update(`${ts.version}\0${filename}\0${source}`)
    .digest('hex');
  const cached = path.join(cacheDir, `${key}.js`);
  let outputText;
  try {
    outputText = fs.readFileSync(cached, 'utf8');
  } catch {
    outputText = transpile(source, filename);
    // written under another name and renamed: a reader never sees half a file
    const temporary = `${cached}.${process.pid}`;
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(temporary, outputText);
    try {
      fs.renameSync(temporary, cached);
    } catch {
      // Windows refuses to replace a file that another process is reading: that
      // one is there already, with the same content
      fs.rmSync(temporary, { force: true });
    }
  }
  module._compile(outputText, filename);
};
