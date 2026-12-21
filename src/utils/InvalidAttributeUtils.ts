/**
 * The members of one object that the caller of a function does not control, read as OWN DATA properties only: a
 * member that the object inherits, a getter, a hole of an array and anything that throws when it is asked (a revoked
 * proxy) all read as absent, and no getter is ever run.
 * @param {unknown} holder the object to read from
 * @param {string} key the name of the member
 * @returns {unknown} the value of the own data property, or undefined
 */
function ownDataValue(holder: unknown, key: string): unknown {
  if (holder === null || typeof holder !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(holder, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

/**
 * The attributes that the server named as valid when it refused a write with 400 "Invalid attribute specified.", as far
 * as a repair of that write may rely on them. A repair removes every attribute of the object that is not in the list
 * and writes the object again, so a list that names no attribute (an empty list), a list that is not an array, a list
 * with a member that is not a name and a list that cannot be read safely must NOT start a repair: the repair would
 * write the object with nothing of what the caller sent. Only a non-empty array of strings gives a list.
 *
 * The list is read once, from own data properties only, and given back as a new array, so that a caller may add the
 * names of the system attributes to it without changing the answer of the server, and so that the list a caller
 * works with cannot change under it.
 * @param {unknown} response the failed response of the write (`error.response`), or anything the caller has
 * @returns {string[] | undefined} a copy of `response.data.detail.validAttributes` when it is a non-empty array of strings, otherwise undefined (the write is not repaired and the error of the server is the failure)
 */
export function readValidAttributesToRepair(
  response: unknown
): string[] | undefined {
  try {
    const list = ownDataValue(
      ownDataValue(ownDataValue(response, 'data'), 'detail'),
      'validAttributes'
    );
    if (!Array.isArray(list)) return undefined;
    const length = ownDataValue(list, 'length');
    if (typeof length !== 'number' || !Number.isSafeInteger(length)) {
      return undefined;
    }
    const names: string[] = [];
    for (let index = 0; index < length; index++) {
      const name = ownDataValue(list, String(index));
      // a hole, a getter and a member that is not text all end here
      if (typeof name !== 'string') return undefined;
      names.push(name);
    }
    return names.length > 0 ? names : undefined;
  } catch {
    // a revoked proxy or a trap that throws: nothing can be relied on
    return undefined;
  }
}

/**
 * The members that say which object it is, and not what it holds: the id, the type and the revision. A repair that
 * leaves no other member writes an object that holds nothing of what the caller sent, so it does not count them.
 *
 * What each repair keeps of them by itself, when the server does not list them: the journey (a node, an inner node and
 * the tree) and the OAuth2 client keep `_id`; the administrator federation provider keeps `_id` and `_type`; the
 * trusted JWT issuer keeps `_id` and `_type` and never judges them; the social identity provider keeps none of them,
 * only what the list names. In every module the three names are only reserved: they never make a repair worth sending.
 */
export const RESERVED_MEMBERS: readonly string[] = ['_id', '_type', '_rev'];

/** One member of an object that a repair may keep: its name and its own descriptor (a getter is never run). */
type Member = { name: string; descriptor: PropertyDescriptor };

/**
 * Whether JSON leaves a value out of the object it writes: `undefined`, a function and a symbol. A member with such a
 * value is not sent, so it does not make a repair worth sending.
 * @param {unknown} value the value of a member
 * @returns {boolean} true when the member is not part of what is sent
 */
function isLeftOutOfJson(value: unknown): boolean {
  return (
    value === undefined ||
    typeof value === 'function' ||
    typeof value === 'symbol'
  );
}

/**
 * The members of an object that would be sent: its OWN enumerable members, as the repair walks them, without the ones
 * that JSON leaves out. Nothing the object inherits is read and no getter is run: the value of a data property is only
 * looked at to see whether JSON leaves it out, and a getter is a member whose value is not known, so it stays one.
 * @param {unknown} holder the object a repair would cut
 * @returns {Member[] | undefined} the members, or undefined when the object is not an object or cannot be read (a revoked proxy, a trap that throws)
 */
function readMembers(holder: unknown): Member[] | undefined {
  if (holder === null || typeof holder !== 'object') return undefined;
  try {
    const members: Member[] = [];
    for (const name of Object.keys(holder)) {
      const descriptor = Object.getOwnPropertyDescriptor(holder, name);
      if (!descriptor) continue;
      if ('value' in descriptor && isLeftOutOfJson(descriptor.value)) continue;
      members.push({ name, descriptor });
    }
    return members;
  } catch {
    // a revoked proxy or a trap that throws: nothing can be relied on
    return undefined;
  }
}

/**
 * Whether one of the members is not reserved and is named in the list.
 * @param {Member[]} members the members of an object
 * @param {ReadonlySet<string>} accepted the names the server accepts
 * @returns {boolean} true when the repair keeps a member that is not reserved
 */
function keepsAnyOf(members: Member[], accepted: ReadonlySet<string>): boolean {
  return members.some(
    ({ name }) => !RESERVED_MEMBERS.includes(name) && accepted.has(name)
  );
}

/**
 * Whether a repair that leaves out every member of the object that is not in the list would leave a member other than
 * the reserved ones. A repair that would not (the list names none of the members, or only the id, the type and the
 * revision) must not be sent: it would replace the stored object with one that holds nothing of what the caller sent.
 * It is decided from the names and from whether JSON keeps the value, before anything is removed, and the object is not
 * changed.
 *
 * An object that is not an object, or that cannot be read, is one that cannot be relied on: the answer is false.
 * @param {unknown} holder the object the repair would cut
 * @param {readonly string[]} validAttributes the names the server accepts (the list of `readValidAttributesToRepair`)
 * @returns {boolean} true when the repair keeps at least one member that is not reserved
 */
export function repairKeepsAMember(
  holder: unknown,
  validAttributes: readonly string[]
): boolean {
  const members = readMembers(holder);
  return members ? keepsAnyOf(members, new Set(validAttributes)) : false;
}

/**
 * The same question for an object whose members are sections, as an OAuth2 client is: the repair leaves out the
 * attributes of each section that are not in the list and keeps the section, and it keeps every member that is not a
 * section as it is. So a member that is not a section (and is not reserved) is kept, and a section is kept when one of
 * its own attributes is listed and is not reserved. The reserved members of the object are not looked into.
 *
 * An object, or a section, that is not an object or cannot be read is one that cannot be relied on: the answer is
 * false, whatever the other sections hold. So is an object that has a getter among its own members (not reserved), also
 * when a section would keep attributes: the repair reads each member to see whether it is a section, so it would run
 * the getter, and the repair does not run code of the object. Real data never has a getter, and a plain data object
 * that has no getter is repaired as before.
 * @param {unknown} holder the object the repair would cut
 * @param {readonly string[]} validAttributes the names the server accepts (the list of `readValidAttributesToRepair`)
 * @returns {boolean} true when the repair keeps at least one member that is not reserved
 */
export function repairKeepsAMemberOfASection(
  holder: unknown,
  validAttributes: readonly string[]
): boolean {
  const members = readMembers(holder);
  if (!members) return false;
  const accepted = new Set(validAttributes);
  let kept = false;
  for (const { name, descriptor } of members) {
    if (RESERVED_MEMBERS.includes(name)) continue;
    // the repair reads the member to see whether it is a section: a getter would be run, so it is not relied on
    if (!('value' in descriptor)) return false;
    const section = descriptor.value;
    if (section !== null && typeof section === 'object') {
      const attributes = readMembers(section);
      if (!attributes) return false;
      if (keepsAnyOf(attributes, accepted)) kept = true;
    } else {
      kept = true;
    }
  }
  return kept;
}
