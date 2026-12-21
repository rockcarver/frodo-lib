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
