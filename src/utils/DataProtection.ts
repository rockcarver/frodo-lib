/**
 * Data is stored in base64 format. Initially it was binary data
 * Format used in this encryption module.
 * inspired by AndiDittrich
 * +--------------------+-----------------------+----------------+----------------+
 * | SALT               | Initialization Vector | Auth Tag       | Payload        |
 * | Used to derive key | AES GCM XOR Init      | Data Integrity | Encrypted Data |
 * | 64 Bytes, random   | 16 Bytes, random      | 16 Bytes       | (N-96) Bytes   |
 * +--------------------+-----------------------+----------------+----------------+
 * This module doesn't take care of data persistence, it's assumed the consuming method/class/package will do so.
 */
import crypto from 'crypto';
import fs, { promises as fsp } from 'fs';
import path from 'path';
import { promisify } from 'util';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { printMessage } from './Console';
import {
  createSecureFileExclusiveSync,
  secureExistingFileSync,
} from './ExportImportUtils';
import { getFrodoHome } from './FrodoUtils';

const scrypt = promisify(crypto.scrypt);
// using WeakMaps for added security since it gets garbage collected
const _masterKey = new WeakMap();
const _nonce = new WeakMap();
const _salt = new WeakMap();
const _key = new WeakMap();
const _encrypt = new WeakMap();

/**
 * Tighten the permissions of the master key file on disk, without deriving
 * or touching a key — for callers that run on every command invocation
 * (e.g. initConnectionProfiles) and want to self-heal a key file left
 * over from an older frodo version, even when this particular command
 * never ends up calling encrypt()/decrypt() (e.g. connection profiles that
 * are already fully migrated, so no secret gets encrypted this run).
 * A no-op if the key comes from FRODO_MASTER_KEY (no file involved) or the
 * file doesn't exist yet (it will be created owner-only on first use).
 * @param {string} pathToMasterKey optional explicit master key path, same as the DataProtection constructor
 */
export function secureMasterKeyFile(pathToMasterKey?: string): void {
  if (process.env[Constants.FRODO_MASTER_KEY_KEY]) return;
  const masterKeyPath = masterKeyFile(pathToMasterKey);
  if (fs.existsSync(masterKeyPath)) {
    secureExistingFileSync(masterKeyPath);
  }
}

/**
 * Where the master key file is: the path that is given, else `FRODO_MASTER_KEY_PATH`, else `~/.frodo/masterkey.key`.
 * @param {string} pathToMasterKey optional explicit master key path
 * @returns {string} the path
 */
export function masterKeyFile(pathToMasterKey?: string): string {
  return (
    pathToMasterKey ||
    process.env[Constants.FRODO_MASTER_KEY_PATH_KEY] ||
    path.join(getFrodoHome(), 'masterkey.key')
  );
}

/**
 * Create the master key file, owner-only, when there is none, and tighten the permissions of one that is there. A master key
 * that cannot be persisted is an error: it must not degrade into encryption under an empty key.
 */
function ensureMasterKeyFile(file: string): void {
  if (!fs.existsSync(file)) {
    const masterKey = crypto.randomBytes(32).toString('base64');
    // the directory portion of the path may not exist yet (bare consumers, custom FRODO_MASTER_KEY_PATH); create it (and the
    // key file, owner-only, 0700/0600) so a generated key can actually be persisted. A master key that cannot be persisted
    // must not degrade into empty-key encryption: scrypt('', salt, 32) is recoverable by anyone, so let the failure
    // propagate instead of silently encrypting.
    // Of several processes that start together on a machine that has no key yet, exactly one creates the file and the others
    // use its content: two keys must never be generated, because whatever the loser encrypts with its own key could not be
    // decrypted later.
    try {
      createSecureFileExclusiveSync(file, masterKey);
    } catch (writeError) {
      throw new Error(
        `Unable to create master key file ${file}: ${writeError.message}`,
        { cause: writeError }
      );
    }
  } else {
    // self-heal an existing key file created by an older frodo version that didn't restrict permissions
    secureExistingFileSync(file);
  }
}

/**
 * The content of the master key file, read at once; `FRODO_MASTER_KEY`, which outranks it, is not looked at. With `create` false
 * the file is never made, and there is no key when there is none.
 * @param {string} pathToMasterKey optional explicit master key path
 * @param {boolean} create whether to create the file when there is none
 * @returns {{ key: string, created: boolean, path: string } | undefined} the key, whether the file was created now and where it is
 */
export function readMasterKeyFile(
  pathToMasterKey: string | undefined,
  create: boolean
): { key: string; created: boolean; path: string } | undefined {
  const file = masterKeyFile(pathToMasterKey);
  const exists = fs.existsSync(file);
  if (!exists && !create) return undefined;
  ensureMasterKeyFile(file);
  const key = fs.readFileSync(file, 'utf8');
  return key ? { key, created: !exists, path: file } : undefined;
}

class DataProtection {
  constructor({
    pathToMasterKey = undefined,
    sessionKey = undefined,
    state,
  }: {
    pathToMasterKey?: string;
    sessionKey?: string;
    state: State;
  }) {
    const masterKeyPath = () => masterKeyFile(pathToMasterKey);
    // Generates a 256bit master key and base64-encodes it. This master key is used to derive the key for encryption. this key should be protected by an HSM or KMS
    _masterKey.set(this, async () => {
      if (!sessionKey) {
        try {
          if (process.env[Constants.FRODO_MASTER_KEY_KEY])
            return process.env[Constants.FRODO_MASTER_KEY_KEY];
          ensureMasterKeyFile(masterKeyPath());
          return await fsp.readFile(masterKeyPath(), 'utf8');
        } catch (err) {
          printMessage({ message: err.message, type: 'error', state });
          // Rethrow so callers see the failure through their existing error
          // semantics (profile ops throw FrodoError, token ops catch+false)
          // instead of silently proceeding with a degenerate empty master key.
          throw err;
        }
      } else {
        return sessionKey;
      }
    });

    // the nonce for AES GCM
    _nonce.set(this, () => crypto.randomBytes(16));

    // The salt
    _salt.set(this, () => crypto.randomBytes(64));

    // The function that derives the key, this supports sync and async operations
    _key.set(
      this,
      async (masterKey, salt) => await scrypt(masterKey, salt, 32)
    );

    // private method to encrypt and return encrypted data. cleaner code
    _encrypt.set(this, (key, nonce, data, salt) => {
      const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
      const encrypted = Buffer.concat([
        cipher.update(JSON.stringify(data), 'utf8'),
        cipher.final(),
      ]);
      const tag = cipher.getAuthTag();
      const buffer = Buffer.concat([salt, nonce, tag, encrypted]);
      return buffer.toString('base64');
    });
  }

  async encrypt(data) {
    const nonce = _nonce.get(this)();
    const salt = _salt.get(this)();
    const masterKey = await _masterKey.get(this)();
    const key = await _key.get(this)(masterKey, salt);
    return _encrypt.get(this)(key, nonce, data, salt);
  }

  async decrypt(data) {
    const buffer = Buffer.from(data.toString(), 'base64');
    const salt = buffer.subarray(0, 64);
    const nonce = buffer.subarray(64, 80);
    const tag = buffer.subarray(80, 96);
    const encrypted = buffer.subarray(96);
    const masterKey = await _masterKey.get(this)();
    const key = await _key.get(this)(masterKey, salt);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAuthTag(tag);
    return JSON.parse(
      decipher.update(encrypted.toString('binary'), 'binary', 'utf8') +
        decipher.final('utf8')
    );
  }
}
export default DataProtection;
