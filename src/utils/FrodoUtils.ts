import os from 'os';
import path from 'path';
import { answerBodyOf } from './ErrorSerializationUtils';
import { answerWithoutRequestValues } from './RequestOutputUtils';

export type FrodoUtils = {
  /**
   * Get the Frodo home directory path.
   * @returns {string} absolute path to the Frodo home directory
   */
  getFrodoHome(): string;
  /**
   * Helper function that returns a promise after a specified time. Used for sleeping Frodo execution.
   * @param {number} ms Number of milliseconds to sleep
   * @returns {Promise<void>} The promise that is fulfilled after the specified number of milliseconds
   */
  sleep(ms: number): Promise<void>;
  /**
   * The body of the answer to a failed request as it may be printed, for a
   * caller that writes the answer of a request error itself: without the values
   * of the request that the server repeats in it and without what is a
   * credential by its shape. `error.response.data` stays as the server sent it,
   * for code that decides on it. The error of a request is what it takes, not
   * an error that wraps one.
   * @param {unknown} error the error of a request
   * @returns {unknown} the body, the same value when nothing in it is replaced
   */
  getPrintableResponseData(error: unknown): unknown;
};

export default (): FrodoUtils => {
  return {
    getFrodoHome(): string {
      return getFrodoHome();
    },
    sleep(ms: number): Promise<void> {
      return sleep(ms);
    },
    getPrintableResponseData(error: unknown): unknown {
      // an error that the library did not make holds its request too
      return answerBodyOf(error, () => answerWithoutRequestValues(error));
    },
  };
};

/**
 * Get the Frodo home directory path in an OS-independent way.
 * @returns {string} absolute path to the Frodo home directory
 */
export function getFrodoHome(): string {
  return path.join(os.homedir(), '.frodo');
}

/**
 * Helper function that returns a promise after a specified time. Used for sleeping Frodo execution.
 * @param {number} ms Number of milliseconds to sleep
 * @returns {Promise<void>} The promise that is fulfilled after the specified number of milliseconds
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
