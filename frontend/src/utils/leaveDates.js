// Leave cannot be applied for days that have passed (the server refuses it too).

/** Today in East Africa (UTC+3) as YYYY-MM-DD: the earliest day leave can start. */
export const todayEat = (now = new Date()) => new Date(now.getTime() + 3 * 3600000).toISOString().slice(0, 10);

/** True when a YYYY-MM-DD start date is before today. */
export const isPastDay = (value, now = new Date()) => !!value && String(value).slice(0, 10) < todayEat(now);

export const PAST_LEAVE_MESSAGE = 'Leave cannot be applied for days that have already passed. Choose today or a later date.';
