// Cheap, offline relevance scoring. Decides which messages are worth an AI look
// (saves Groq quota) and acts as the fallback when the AI is unavailable.
const config = require('../config');

// Weight 2: strongly suggests something the reader must act on or know.
const STRONG = [
  'assignment', 'quiz', 'exam', 'deadline', 'due', 'submit', 'submission', 'scholarship',
  'internship', 'application', 'apply', 'venue', 'reschedul', 'postpone', 'cancel', 'urgent',
  'announcement', 'notice', 'hackathon', 'registration', 'register', 'fees', 'results',
  'attendance', 'mid-sem', 'midsem', 'interview', 'recruit', 'vacancy', 'grant', 'bursary',
  'compulsory', 'mandatory', 'asap', 'emergency',
];
// Weight 1: relevant in combination with other signals.
const MEDIUM = [
  'lecture', 'lecturer', 'class', 'test', 'project', 'meeting', 'notes', 'slides', 'tutorial',
  'lab', 'practical', 'presentation', 'opportunity', 'webinar', 'workshop', 'seminar',
  'reminder', 'important', 'tomorrow', 'tonight', 'today', 'form', 'link', 'zoom', 'meet.google',
  'timetable', 'syllabus', 'past question', 'group work', 'please note', 'kindly', 'attention',
  'everyone', 'all students', 'rep', 'hall', 'room', 'course',
];

const TIME_RE = /\b\d{1,2}([:.]\d{2})?\s?(am|pm|hrs?)\b/i;
const DATE_RE = /\b(\d{1,2}(st|nd|rd|th)?\s+(of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?\b|\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?)/i;
const URL_RE = /https?:\/\/\S+/i;

const DOC_TYPES = new Set(['document']);
const DOC_EXT_RE = /\.(pdf|docx?|pptx?|xlsx?|csv|zip|rar|txt)$/i;

// Whole-word matching: "exam" must not fire on "example", "lab" not on "available".
// Stems of 6+ letters (reschedul, announcement) also match their endings.
const reCache = new Map();
function wordRe(kw) {
  if (!reCache.has(kw)) {
    const e = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    reCache.set(kw, new RegExp('(?<![a-z0-9])' + e + (kw.length >= 6 ? '[a-z]*' : '(?:s|es|ed|d)?') + '(?![a-z0-9])', 'i'));
  }
  return reCache.get(kw);
}
function includesAny(lower, words) {
  let n = 0;
  for (const w of words) if (wordRe(w).test(lower)) n++;
  return n;
}

// "MATH220", "math 220" and "Math-220" all count as the course MATH220.
const courseRes = config.COURSE_CODES.map((c) => {
  const m = c.match(/^([A-Z]+)(\d{3}[A-Z]?)$/);
  return m ? new RegExp(`(?<![a-z0-9])${m[1]}[\\s-]?${m[2]}(?![a-z0-9])`, 'i') : null;
}).filter(Boolean);
const mentionsMyCourse = (body) => courseRes.some((re) => re.test(body));

/**
 * @param {{body:string, msgType:string, fileName?:string, mentionsMe?:boolean}} m
 * @returns {{score:number, category:string}}
 */
function score(m) {
  const body = (m.body || '').trim();
  const lower = body.toLowerCase();
  let s = 0;

  const isDoc = DOC_TYPES.has(m.msgType) || (m.fileName && DOC_EXT_RE.test(m.fileName));
  if (isDoc) s += 3;

  const words = body ? body.split(/\s+/).length : 0;
  if (words >= 3 || isDoc) {
    s += Math.min(includesAny(lower, STRONG), 3) * 2;
    s += Math.min(includesAny(lower, MEDIUM), 3);
    if (TIME_RE.test(body)) s += 1;
    if (DATE_RE.test(body)) s += 1;
    if (URL_RE.test(body)) s += 1;
  }
  if (m.mentionsMe) s += 2;
  if (mentionsMyCourse(body)) s += 3;
  if (words > 120) s -= 1; // long rambles are usually chatter or forwards

  return { score: Math.max(0, s), category: guessCategory(lower, isDoc) };
}

function guessCategory(lower, isDoc) {
  // opportunities first: "scholarship application … submit by" is an opportunity, not coursework
  if (/\b(scholarship|internship|vacanc|recruit|grant|bursary|hackathon|opportunit|interview|apply|application)/.test(lower)) return 'opportunity';
  if (/\b(assignment|quiz|exam|submit|submission|deadline|due|test|project|presentation|mid-?sem)/.test(lower)) return 'academic';
  if (/\b(meeting|venue|reschedul|postpone|cancel|lecture|class|zoom|meet\.google|timetable)/.test(lower)) return 'schedule';
  if (/\b(fees|payment|momo|dues|pay)\b/.test(lower)) return 'payment';
  if (isDoc) return 'document';
  return 'general';
}

const MIN_AI_SCORE = 2;     // worth an AI check
// When the AI is unavailable, alert on keywords alone. Missing a deadline costs far more
// than one extra alert, so this bar is deliberately low ("assignment ... 9PM" scores 3).
const DIRECT_ALERT_SCORE = 3;

function isMutedName(name) {
  const n = (name || '').toLowerCase();
  return config.MUTED_GROUPS.some((frag) => n.includes(frag));
}

module.exports = { score, MIN_AI_SCORE, DIRECT_ALERT_SCORE, isMutedName };
