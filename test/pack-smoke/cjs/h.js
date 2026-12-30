'use strict';
// Helpers of the CommonJS probes. Each probe prints one line, `RESULT {json}`, and sets the exit code:
// scripts/pack-smoke.mjs reads the line and the exit code. The probes run in a scratch consumer folder
// where the packed package is installed under node_modules.
exports.PKG = '@rockcarver/frodo-lib';
exports.HOST = 'https://openam-matrix.example.com/am';

exports.report = (id, ok, detail = {}) => {
  console.log('RESULT ' + JSON.stringify({ id, ok, ...detail }));
  if (!ok) process.exitCode = 1;
};

exports.fail = (id, e) => {
  console.log(
    'RESULT ' +
      JSON.stringify({
        id,
        ok: false,
        code: e && e.code,
        message: String((e && e.message) || e)
          .split('\n')[0]
          .slice(0, 300),
      })
  );
  process.exitCode = 1;
};

// The environment variables that scripts/pack-smoke.mjs removes from the environment of every probe: Node.js options
// and proxy settings of the machine must not reach the code under test. Returns the names that are set.
exports.leakedEnv = () =>
  Object.keys(process.env).filter((key) =>
    /^(https?_proxy|all_proxy|node_options)$/i.test(key)
  );

// ------------------------------------------------------------------------------------------------------------------
// T10: record and replay (Polly) is loaded only by a process that sets FRODO_MOCK.
//
// The packed package holds none of the packages of Polly (T9); a program that records or replays installs them, and
// scripts/pack-smoke.mjs puts them into the consumer folder for these checks. The probes measure what was LOADED: the
// packages of @pollyjs with a file in require.cache (they are CommonJS, so an import() of them shows there too) in a
// process that loaded the package and made one login round trip. The control is a process with FRODO_MOCK=1: it must
// have loaded them, so that the probe cannot pass because it looks in the wrong place.
//
// A second witness is another package of Polly: graceful-fs, which its file persister loads, replaces fs.close and
// fs.closeSync in the process the moment it is evaluated. A process without FRODO_MOCK must leave both alone, the
// control must have replaced them.
//
// The modules these functions need are required inside them, so that the other probes, which share this file, load
// nothing they do not use (a Node.js built without the inspector would otherwise fail every probe).
// ------------------------------------------------------------------------------------------------------------------

/** The packages that the library imports for record and replay. */
const POLLY_IMPORTS = ['adapter-node-http', 'core', 'persister-fs'];

/** Every file of a package of @pollyjs that this process has loaded. */
exports.loadedPollyFiles = () =>
  Object.keys(require.cache).filter((file) =>
    /[\\/]@pollyjs[\\/]/.test(file)
  );

/** The names of the packages of @pollyjs that this process has loaded. */
const loadedPolly = () =>
  [
    ...new Set(
      exports
        .loadedPollyFiles()
        .map((file) => /[\\/]@pollyjs[\\/]([^\\/]+)/.exec(file)[1])
    ),
  ].sort();

/** The message of an error and of every error it wraps (a FrodoError lists them in originalErrors). */
exports.messagesOf = function messagesOf(error, depth = 0) {
  if (!error || depth > 4) return [];
  return [
    String(error.message ?? error),
    ...(error.originalErrors ?? []).flatMap((e) => messagesOf(e, depth + 1)),
    ...messagesOf(error.cause, depth + 1),
  ];
};

/**
 * The measuring side of T10, run in a child: load the package with `load` (a require or an import), make one login
 * round trip against a fake AM and print one `MEASURE {json}` line.
 */
exports.measurePolly = async (load) => {
  const fs = require('node:fs');
  const { start } = require('../fakeAm.cjs');
  const closeBefore = [fs.close, fs.closeSync];
  const { frodo } = await load();
  const fake = await start();
  const out = {};
  try {
    const instance = frodo.createInstance({
      host: `http://127.0.0.1:${fake.port}/am`,
      username: 'amadmin',
      password: 'secret',
      deploymentType: 'classic',
    });
    out.login = !!(await instance.login.getTokens());
  } catch (e) {
    out.login = false;
    out.error = String((e && e.message) || e)
      .split('\n')[0]
      .slice(0, 200);
  } finally {
    fake.server.close();
  }
  out.requests = fake.log.length;
  out.fsClosePatched =
    fs.close !== closeBefore[0] || fs.closeSync !== closeBefore[1];
  out.polly = loadedPolly();
  console.log('MEASURE ' + JSON.stringify(out));
};

/** The environment of a child: the one of this process, without any record and replay variable, plus `extra`. */
function envWithout(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^FRODO_(MOCK|TEST_NAME|POLLY)/.test(key)) delete env[key];
  }
  return { ...env, ...extra };
}

/**
 * The judging side of T10: run `probeFile measure` twice. Without FRODO_MOCK no package of @pollyjs must be loaded,
 * fs.close and fs.closeSync must be the ones of Node.js and the login must work; with FRODO_MOCK=1 (the control, an
 * empty recordings folder of its own) the packages that the library imports must be loaded and both functions must be
 * replaced. Where the control prints the localStorage warning of Node.js 26 (it comes from a package of Polly), the
 * run without FRODO_MOCK must not print it.
 */
exports.checkPollyLoadedLazily = (probeFile) => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const recordings = fs.mkdtempSync(path.join(os.homedir(), 'polly-lazy-'));
  const measure = (label, extra) => {
    const r = spawnSync(process.execPath, [probeFile, 'measure'], {
      env: envWithout(extra),
      encoding: 'utf8',
      timeout: 90_000,
    });
    const line = r.stdout
      .split('\n')
      .filter((l) => l.startsWith('MEASURE '))
      .pop();
    if (r.status !== 0 || !line) {
      throw new Error(
        `${label} exited ${r.status ?? r.signal}: ${`${r.stdout}\n${r.stderr}`.trim().slice(-600)}`
      );
    }
    return { ...JSON.parse(line.slice('MEASURE '.length)), stderr: r.stderr };
  };
  try {
    const plain = measure('the run without FRODO_MOCK', {});
    const control = measure('the control run', {
      FRODO_MOCK: '1',
      FRODO_MOCK_DIR: recordings,
    });
    const warning = /localStorage is not available/;
    const warned = warning.test(plain.stderr);
    const controlWarned = warning.test(control.stderr);
    const ok =
      plain.login === true &&
      plain.polly.length === 0 &&
      POLLY_IMPORTS.every((name) => control.polly.includes(name)) &&
      plain.fsClosePatched === false &&
      control.fsClosePatched === true &&
      !(controlWarned && warned);
    return {
      ok,
      polly: plain.polly,
      controlPolly: control.polly,
      fsClosePatched: plain.fsClosePatched,
      controlFsClosePatched: control.fsClosePatched,
      login: plain.login,
      requests: plain.requests,
      warned,
      controlWarned,
    };
  } finally {
    fs.rmSync(recordings, { recursive: true, force: true });
  }
};
