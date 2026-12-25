'use strict';
// T13: without the record and replay packages a program that sets FRODO_MOCK is refused before any request.
// scripts/pack-smoke.mjs runs this probe in a folder outside the repository that holds the packed package and no
// package of Polly, as this file and as the CommonJS bundle that esbuild makes of it. A login against a fake classic
// AM on 127.0.0.1:
//   1. without FRODO_MOCK it works (so that the folder, the package and the fake AM are as they have to be);
//   2. with FRODO_MOCK=1 and with FRODO_MOCK=record it is refused with the message of the library, and the fake AM
//      sees no request.
// Run without a role, this probe is the parent that judges; with P10_ROLE=login it is a child that logs in once.
const { spawn } = require('node:child_process');
const { report, fail, messagesOf, PKG } = require('./h.js');
const { start } = require('../fakeAm.cjs');

const REFUSAL = 'record and replay is not available';

/** The child: one login against the fake AM named in P10_HOST; prints one `CHILD {json}` line. */
async function login() {
  const { frodo } = require(PKG);
  const out = {};
  try {
    const instance = frodo.createInstance({
      host: `${process.env.P10_HOST}/am`,
      username: 'amadmin',
      password: 'secret',
      deploymentType: 'classic',
    });
    out.login = !!(await instance.login.getTokens());
  } catch (e) {
    out.login = false;
    out.messages = messagesOf(e);
  }
  console.log('CHILD ' + JSON.stringify(out));
}

/** Run this file as a child that logs in once, with the given value of FRODO_MOCK (none: not set). */
async function run(mock) {
  const fake = await start();
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(FRODO_(MOCK|TEST_NAME|POLLY)|P10_)/.test(key)) delete env[key];
  }
  if (mock !== undefined) env.FRODO_MOCK = mock;
  const result = await new Promise((resolve) => {
    const child = spawn(process.execPath, [__filename], {
      env: {
        ...env,
        FRODO_NO_CACHE: '1',
        P10_ROLE: 'login',
        P10_HOST: `http://127.0.0.1:${fake.port}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      const line = stdout
        .split('\n')
        .filter((l) => l.startsWith('CHILD '))
        .pop();
      resolve({
        status,
        signal,
        child: line ? JSON.parse(line.slice('CHILD '.length)) : null,
        output: `${stdout}\n${stderr}`.trim().slice(-600),
      });
    });
  });
  fake.server.close();
  if (result.status !== 0 || !result.child) {
    throw new Error(
      `the child with FRODO_MOCK=${mock} exited ${result.status ?? result.signal} without a result: ${result.output}`
    );
  }
  return { ...result.child, requests: fake.log.length };
}

async function judge() {
  const plain = await run(undefined);
  if (!plain.login || plain.requests === 0) {
    throw new Error(
      `without FRODO_MOCK the login must work, got ${JSON.stringify(plain)}`
    );
  }
  const runs = { unset: { login: plain.login, requests: plain.requests } };
  for (const mock of ['1', 'record']) {
    const refused = await run(mock);
    const said = (refused.messages ?? []).some((m) => m.includes(REFUSAL));
    if (refused.login || !said || refused.requests !== 0) {
      throw new Error(
        `with FRODO_MOCK=${mock} the login must be refused with "${REFUSAL}" and send nothing, got ${JSON.stringify(refused)}`
      );
    }
    runs[mock] = { refused: said, requests: refused.requests };
  }
  report('p10-mock-refusal', true, { runs });
}

(process.env.P10_ROLE === 'login' ? login() : judge()).catch((e) =>
  fail('p10-mock-refusal', e)
);
