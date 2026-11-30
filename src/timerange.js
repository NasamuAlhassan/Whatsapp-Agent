// Turns what people type into a time window, in local time (TZ_OFFSET_MINUTES):
//   today | yesterday | monday            whole day (up to now)
//   8am-12pm | 8-12 | 2-5pm | 10:30-13:00  a window today
//   yesterday 2pm-6pm | fri 8-11am         a window on another day
//   this morning | afternoon | evening     common parts of the day
//   since 9am | from 9                    from then until now
//   3h | 45m | last 2 hours | 1d          the last N hours/minutes/days
const config = require('../config');

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MAX_SPAN = 7 * DAY;
const tz = () => config.TZ_OFFSET_MINUTES * MIN;

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PARTS = { morning: [6, 12], afternoon: [12, 17], evening: [17, 24], night: [19, 24] };
const pad = (n) => String(n).padStart(2, '0');

/** Epoch ms of local midnight for the local day containing t. */
function localMidnight(t) {
  const l = t + tz();
  return l - (((l % DAY) + DAY) % DAY) - tz();
}

function parseClock(s) {
  s = s.trim();
  if (s === 'noon' || s === 'midday') return { h: 12, m: 0, mer: 'pm' };
  if (s === 'midnight') return { h: 0, m: 0, mer: null, abs: true };
  const m = s.match(/^(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|a|p)?$/);
  if (!m) return null;
  const h = +m[1], min = m[2] ? +m[2] : 0;
  if (min > 59 || h > 24 || (m[3] && (h < 1 || h > 12))) return null;
  return { h, m: min, mer: m[3] ? (m[3][0] === 'p' ? 'pm' : 'am') : null };
}
const conv = (c) => (c.mer ? (c.h % 12) + (c.mer === 'pm' ? 12 : 0) : c.h);

/** Hours (24h) for a start/end pair, filling in am/pm the way people mean it. */
function resolvePair(a, b) {
  let ha, hb;
  if (a.mer && b.mer) { ha = conv(a); hb = conv(b); }
  else if (!a.mer && b.mer) {
    hb = conv(b);
    const base = a.h % 12;
    ha = b.mer === 'pm' && base + 12 <= hb ? base + 12 : (a.h === 12 && b.mer === 'am' ? 0 : a.h);
  } else if (a.mer && !b.mer) {
    ha = conv(a); hb = b.h;
    if (a.mer === 'pm' && hb < 12 && hb + 12 > ha) hb += 12;
  } else {
    // No am/pm at all: "2-5" means the afternoon, "8-12" the morning.
    ha = a.h; hb = b.h;
    if (ha >= 1 && ha <= 6 && !a.abs) { ha += 12; if (hb < 12) hb += 12; }
  }
  if (hb * 60 + b.m <= ha * 60 + a.m && hb < 12 && !b.mer) hb += 12;
  return [ha * HOUR + a.m * MIN, hb * HOUR + b.m * MIN];
}

function dayName(t, now) {
  const d = localMidnight(t), today = localMidnight(now);
  if (d === today) return 'Today';
  if (d === today - DAY) return 'Yesterday';
  const l = new Date(t + tz());
  return `${DOW[l.getUTCDay()]} ${l.getUTCDate()} ${MON[l.getUTCMonth()]}`;
}
function clock(t) { const l = new Date(t + tz()); return `${pad(l.getUTCHours())}:${pad(l.getUTCMinutes())}`; }

/** Human label for a window, e.g. "Today 08:00 to 12:00" or "Mon 28 Nov 14:00 to Tue 29 Nov 09:00". */
function label(from, to, now = Date.now()) {
  const startsAtMidnight = from === localMidnight(from);
  const toNow = to >= now - MIN;
  if (startsAtMidnight && to - from === DAY) return dayName(from, now);
  if (startsAtMidnight && toNow && localMidnight(from) === localMidnight(now)) return 'Today';
  const sameDay = localMidnight(from) === localMidnight(to - 1);
  const endClock = to === localMidnight(to) ? '24:00' : clock(to);
  const end = toNow ? 'now' : sameDay ? endClock : `${dayName(to - 1, now)} ${endClock}`;
  return `${dayName(from, now)} ${clock(from)} to ${end}`;
}

function finish(from, to, now) {
  to = Math.min(to, now);
  if (!(from < to)) return { error: 'That time hasn’t come yet.' };
  if (to - from > MAX_SPAN) return { error: 'Pick a window of 7 days or less.' };
  return { from, to, label: label(from, to, now) };
}

/**
 * @returns {{from:number,to:number,label:string}|{error:string}|null} null when the
 * input is empty (the caller decides the default).
 */
function parseRange(input, now = Date.now()) {
  let s = String(input || '').toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  if (!s) return null;

  // Durations: 3h, 45m, last 2 hours, past 1 day
  let m = s.match(/^(?:the )?(?:last|past)? ?(\d+(?:\.\d+)?) ?(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|d|day|days)$/);
  if (m) {
    const unit = m[2][0] === 'h' ? HOUR : m[2][0] === 'd' ? DAY : MIN;
    return finish(now - parseFloat(m[1]) * unit, now, now);
  }

  // Which day
  let day = localMidnight(now);
  let explicitDay = false;
  // With no day given, a time that hasn't come yet today means the last one: at
  // 11:30, "2-5pm" is yesterday afternoon.
  const pick = (startOffset, endOffset) => {
    const d = !explicitDay && day + startOffset > now ? day - DAY : day;
    let to = d + endOffset;
    if (to <= d + startOffset) to += DAY; // e.g. 10pm-2am
    return finish(d + startOffset, to, now);
  };
  m = s.match(/^(today|yesterday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b,? ?/);
  if (m) {
    if (m[1] === 'yesterday') day -= DAY;
    else if (m[1] !== 'today') {
      const want = WEEKDAYS.findIndex((w) => w.startsWith(m[1].slice(0, 3)));
      const todayDow = new Date(now + tz()).getUTCDay();
      day -= ((todayDow - want + 7) % 7) * DAY;
    }
    s = s.slice(m[0].length).trim();
    explicitDay = true;
  }
  s = s.replace(/^(this|in the|the) /, '').replace(/^(between|from) (?=.*\b(and|to|until|till)\b|.*-)/, '');

  if (!s || s === 'all day' || s === 'whole day') return finish(day, day + DAY, now);
  if (PARTS[s]) return pick(PARTS[s][0] * HOUR, PARTS[s][1] * HOUR);

  // since 9am / from 9 / after 2pm
  m = s.match(/^(?:since|from|after) (.+)$/);
  if (m) {
    const c = parseClock(m[1]);
    if (!c) return { error: `I couldn’t read the time “${m[1]}”.` };
    const h = c.mer ? conv(c) : (c.h >= 1 && c.h <= 6 ? c.h + 12 : c.h);
    const r = pick(h * HOUR + c.m * MIN, DAY);
    return r.error ? r : finish(r.from, now, now); // "since" always runs to now
  }

  // A window: 8am-12pm, 8 to 12, 2pm until 5pm, 9 and 11
  const parts = s.split(/ ?(?:-|\bto\b|\buntil\b|\btill\b|\band\b) ?/).filter(Boolean);
  if (parts.length === 2) {
    const a = parseClock(parts[0]), b = parseClock(parts[1]);
    if (!a || !b) return { error: `I couldn’t read “${input.trim()}”. Try 8am-12pm.` };
    const [fa, fb] = resolvePair(a, b);
    return pick(fa, fb);
  }

  // A single time: from then until now (or the end of that day)
  if (parts.length === 1) {
    const c = parseClock(parts[0]);
    if (c) return pick((c.mer ? conv(c) : c.h) * HOUR + c.m * MIN, DAY);
  }
  return { error: `I couldn’t read “${input.trim()}”. Try 8am-12pm, yesterday 2-6pm, or 3h.` };
}

module.exports = { parseRange, label, localMidnight };
