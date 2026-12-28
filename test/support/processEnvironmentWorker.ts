/**
 * A process of its own for `src/utils/CredentialVariables.unit.test.ts`: the environment of the test runner is an object
 * of its own, so only a real process shows what the system answers for a name. Takes `{ names }` as JSON and prints one
 * JSON line with the names that the library read a value for. Started with `node -r test/support/register-ts.cjs` like
 * the other workers.
 */
import { readProcessEnvironment } from '../../src/utils/CredentialVariables';

const { names } = JSON.parse(process.argv[2]) as { names: string[] };

process.stdout.write(
  `${JSON.stringify({
    read: names.filter((name) => readProcessEnvironment(name) !== undefined),
  })}\n`
);
