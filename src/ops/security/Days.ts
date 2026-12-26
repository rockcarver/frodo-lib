/*
 * A day of the security module is a UTC calendar day written `YYYY-MM-DD`, so
 * that days compare as texts.
 */

/**
 * The day of a point in time.
 *
 * @internal
 * @param date - The point in time.
 * @returns The UTC day.
 */
export function securityDayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Whether a value is a day: text of the form `YYYY-MM-DD` that names a day of
 * the calendar.
 *
 * @internal
 * @param value - The value to inspect.
 * @returns Whether it is a day.
 */
export function isSecurityDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && securityDayOf(date) === value;
}
