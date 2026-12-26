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
 * The time that a run reads dates at: the time of the run when the day is
 * today, so that a preview of today judges as the run of today does, and the
 * start of a later day.
 *
 * @internal
 * @param day - The evaluation day.
 * @param now - The time of the run.
 * @returns The time.
 */
export function securityReadTime(day: string, now: Date): Date {
  return securityDayOf(now) === day ? now : new Date(`${day}T00:00:00.000Z`);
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
