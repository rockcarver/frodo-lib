'use strict';
// A stack trace of the packed build, read through its source map, names a file of the sources and a line and a column
// in it. The package embeds no source text, so the check in pack-smoke.mjs reads that line in this repository.
const { report, fail, PKG } = require('./h.js');
try {
  const { frodo } = require(PKG);
  try {
    frodo.utils.crypto.convertPrivateKeyToPem('');
    report('p09-source-lines', false, { why: 'nothing was thrown' });
  } catch (thrown) {
    const frame = /[\\/](src[\\/]utils[\\/]CryptoUtils\.ts):(\d+):(\d+)/.exec(
      thrown.stack
    );
    report('p09-source-lines', frame !== null, {
      file: frame?.[1],
      line: Number(frame?.[2]),
      column: Number(frame?.[3]),
      stack: frame ? undefined : thrown.stack.slice(0, 600),
    });
  }
} catch (e) {
  fail('p09-source-lines', e);
}
