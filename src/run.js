import { config, kidAlertEmails } from './config.js';
import { load, save } from './store.js';
import { classroomYear } from './classroom-year.js';
import { fetchClassroom, isConnected } from './classroom.js';
import { toLetter, schoolRound } from './grades.js';
import { fetchBlackbaud, hasCreds } from './blackbaud.js';
import { scorecardGrades } from './dashboard.js';
import { recordSnapshot } from './scorecard.js';
import { applyWorkEstimates } from './work-estimate.js';
import { fetchAssignmentFeed, feedUrl, mergeHomework } from './ical.js';
import { email, push } from './notify.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const etHour = () => process.env.FORCE_ET_HOUR ? Number(process.env.FORCE_ET_HOUR) : Number(new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }));
const etWeekday = () => new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short' });
const dayKey = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const dayLabel = d => new Date(d).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });

function doOnDate(due) {
  const d = new Date(due);
  d.setDate(d.getDate() - 1);
  if (d < new Date()) return new Date();
  return d;
}

export function buildPlan(items) {
  const now = new Date();
  const horizon = new Date(now.getTime() + config.planDays * 86400000);
  const upcoming = items.filter(i => i.due && new Date(i.due) <= horizon && (i.status === 'todo' || new Date(i.due) >= now));
  const byDay = {};
  for (const i of upcoming) {
    if (i.status !== 'todo') continue;
    const k = dayKey(doOnDate(i.due));
    (byDay[k] ||= []).push(i);
  }
  return Object.keys(byDay).sort().map(k => ({
    day: k,
    label: dayLabel(k + 'T12:00:00-05:00'),
    items: byDay[k].sort((a, b) => new Date(a.due) - new Date(b.due)),
  }));
}

async function runKid(kid, state, alertsSent) {
  const prev = state[kid.id] || {};
  const out = { ...prev, name: kid.name, gradeLevel: kid.grade, lastRun: new Date().toISOString(), errors: [] };

  if (isConnected(kid.id)) {
    try {
      const cr = await fetchClassroom(kid.id);
      out.homework = cr.items;
      out.classroomCourses = cr.courseInfo;
      out.classroomAt = new Date().toISOString();
    } catch (e) { out.errors.push(`Google Classroom: ${e.message}`); }
  } else out.errors.push('Google Classroom not connected yet');

  // Blackbaud assignment calendar feed: adds assignments that aren't in Classroom.
  if (feedUrl(kid)) {
    try {
      out.bbAssignments = await fetchAssignmentFeed(kid);
      out.bbAssignmentsAt = new Date().toISOString();
    } catch (e) { out.errors.push(`Blackbaud assignment feed: ${e.message}`); }
  }
  const year = classroomYear();
  const classroomHw = (out.homework || []).filter(i => i.source !== 'blackbaud' && year.currentCourse({name:i.course}) && year.currentItem(i.due, i.created));
  if (out.homework || out.bbAssignments?.length) out.homework = mergeHomework(classroomHw, out.bbAssignments);

  let bbError = null;
  if (hasCreds(kid)) {
    try { await fetchBlackbaud(kid); }
    catch (e) { bbError = e.message; console.error(`blackbaud ${kid.id}:`, e.message); }
  }
  const bb = load(`bb-${kid.id}`, null);
  if (bbError) out.errors.push(`Blackbaud login: ${bbError}`);
  if (bb) {
    out.grades = bb.courses.map(c => ({ ...c, letter: c.grade != null ? toLetter(c.grade) : c.letter }));
    out.schoolYear = bb.year;
    out.gradesAt = bb.at;
    if (Date.now() - new Date(bb.at) > config.gradeStaleHours * 3600000) out.errors.push(`Blackbaud: grades not refreshed since ${new Date(bb.at).toLocaleString('en-US', { timeZone: 'America/New_York' })}. Grades sync when ${kid.name} opens Blackbaud in Chrome with the School Tracker sync script installed.`);
  } else out.errors.push(`Blackbaud: no grades received yet. Install the sync script (see /setup), then have ${kid.name} open Blackbaud in Chrome.`);

  // Classes with no running Blackbaud grade: estimate from Classroom work + syllabus weights.
  applyWorkEstimates(kid, out);

  // Latest Blackbaud report-card letters (kids.json reportCards). Used as the grade for
  // classes with no running Blackbaud gradebook (e.g. Chinese).
  const terms = Object.keys(kid.reportCards || {});
  const lastTerm = terms[terms.length - 1];
  const rc = lastTerm ? kid.reportCards[lastTerm] : {};
  const base = n => String(n || '').replace(/\s*-\s*[A-Z]\s*\([A-Z]\)\s*$/, '').replace(/\s*-\s*\d+$/, '').trim().toLowerCase();
  out.reportTerm = lastTerm || null;
  const excluded = (kid.excludeClasses || []).map(x => x.toLowerCase());
  const isExcluded = n => excluded.some(x => String(n || '').toLowerCase().startsWith(x));
  out.grades = (out.grades || []).filter(g => !isExcluded(g.course));
  if (out.homework) out.homework = out.homework.filter(i => !isExcluded(i.course));
  out.grades = (out.grades || []).map(g => {
    const letter = Object.entries(rc).find(([c]) => c.toLowerCase() === base(g.course))?.[1] || null;
    const manual = Object.entries(kid.manualGrades || {}).find(([c]) => c.toLowerCase() === base(g.course))?.[1];
    if (g.grade == null && manual) return { ...g, reportLetter: letter, grade: manual.grade, letter: toLetter(manual.grade), source: manual.note || 'entered manually' };
    return { ...g, reportLetter: letter, ...(g.grade == null && letter ? { letter, source: `${lastTerm} report card` } : {}) };
  });

  if (out.grades?.length) recordSnapshot(kid.id, scorecardGrades({ ...kid, data:out, publishedReport:load('report-card-'+kid.id,null), reviewedScores:load('reviewed-scores-'+kid.id,null) }));

  out.plan = buildPlan(out.homework || []);
  out.missing = (out.homework || []).filter(i => i.status === 'missing');

  // ---- alerts ----
  const T = config.aThreshold;
  const alerts = [];
  for (const c of out.grades || []) {
    if (c.grade == null && c.reportLetter && !/^A\+?$/.test(c.reportLetter)) {
      const key = `${kid.id}|rc|${out.reportTerm}|${c.course}|${c.reportLetter}`;
      if (!alertsSent[key]) alerts.push({ key, text: `${c.course}: ${c.reportLetter} on ${out.reportTerm} report card (no running grade in Blackbaud)` });
    }
    if (c.grade != null && schoolRound(c.grade) < T) {
      const key = `${kid.id}|course|${c.course}|${schoolRound(c.grade)}`;
      if (!alertsSent[key]) alerts.push({ key, text: `${c.course}: overall ${c.grade}% → ${schoolRound(c.grade)} (${toLetter(c.grade)})` });
    }
    for (const a of c.assignments || []) {
      if (a.pct != null && schoolRound(a.pct) < T) {
        const key = `${kid.id}|bbassign|${c.course}|${a.id || a.title}`;
        if (!alertsSent[key]) alerts.push({ key, text: `${c.course} – ${a.title}: ${a.pct}%` });
      }
    }
  }
  for (const i of out.homework || []) {
    if (i.pct != null && schoolRound(i.pct) < T) {
      const key = `${kid.id}|crgrade|${i.id}`;
      if (!alertsSent[key]) alerts.push({ key, text: `${i.course} – ${i.title}: ${i.pct}% (Classroom)` });
    }
    if (i.status === 'missing') {
      const key = `${kid.id}|missing|${i.id}`;
      if (!alertsSent[key]) alerts.push({ key, text: `MISSING: ${i.course} – ${i.title} (was due ${dayLabel(i.due)})` });
    }
  }
  const stale = out.errors.find(e => e.includes('not refreshed'));
  if (stale && !prev.errors?.some(e => e.includes('not refreshed'))) {
    alerts.push({ key: `${kid.id}|err|${Date.now()}`, text: stale });
  }

  if (alerts.length) {
    const dash = `${config.baseUrl}/kid/${kid.id}?key=${encodeURIComponent(config.dashboardKey)}`;
    const html = `<p><b>${esc(kid.name)}</b> – below an A / missing work:</p><ul>${alerts.map(a => `<li>${esc(a.text)}</li>`).join('')}</ul><p><a href="${dash}">Open dashboard</a></p>`;
    await push(`${kid.name}: ${alerts.length} alert${alerts.length > 1 ? 's' : ''}`, alerts.map(a => a.text).join('\n').slice(0, 3500), dash);
    for (const a of alerts) alertsSent[a.key] = new Date().toISOString();
  }
  out.recentAlerts = [...alerts.map(a => ({ at: new Date().toISOString(), text: a.text })), ...(prev.recentAlerts || [])].slice(0, 50);

  // ---- new assignments posted in Classroom since the last check ----
  if (out.homework?.length) {
    let seen = load(`seen-${kid.id}`, null);
    const ids = out.homework.map(i => i.id);
    // First time the Blackbaud feed is connected: treat its existing assignments as already seen.
    const bbIds = out.homework.filter(i => i.source === 'blackbaud').map(i => i.id);
    if (seen && bbIds.length && !load(`ical-seeded-${kid.id}`, false)) {
      seen = [...seen, ...bbIds];
      save(`ical-seeded-${kid.id}`, true);
    }
    if (seen) {
      const known = new Set(seen);
      const fresh = out.homework.filter(i => !known.has(i.id) && i.status === 'todo' && i.due && !/CLASS OF|Wheels|Advisory/i.test(i.course))
        .sort((a, b) => new Date(a.due) - new Date(b.due));
      if (fresh.length) {
        const dash = `${config.baseUrl}/kid/${kid.id}?key=${encodeURIComponent(config.dashboardKey)}`;
        const html = `<p><b>New assignment${fresh.length > 1 ? 's' : ''} posted for ${esc(kid.name)}:</b></p><ul>${fresh.map(i => `<li><b>${esc(i.course)}</b>: <a href="${esc(i.link)}">${esc(i.title)}</a>, due <b>${esc(dayLabel(i.due))}</b> <i>(${i.source === 'blackbaud' ? 'Blackbaud' : 'Google Classroom'})</i></li>`).join('')}</ul><p>If you already worked ahead this week, add ${fresh.length > 1 ? 'these' : 'this'} to your plan.</p><p><a href="${dash}">Dashboard</a></p>`;
        await push(`${kid.name}: ${fresh.length} new assignment${fresh.length > 1 ? 's' : ''}`, fresh.map(i => `${i.course}: ${i.title} (due ${dayLabel(i.due)})`).join('\n').slice(0, 3500), dash);
        out.recentAlerts = [{ at: new Date().toISOString(), text: `New: ${fresh.map(i => `${i.course} – ${i.title} (due ${dayLabel(i.due)})`).join('; ')}` }, ...(out.recentAlerts || [])].slice(0, 50);
      }
    }
    save(`seen-${kid.id}`, [...new Set([...(seen || []), ...ids])]);
  }

  // A newly enrolled Classroom-only student has no homework data until the first import.
  if (kid.classroomOnly && !out.classroomAt) return out;

  // ---- ONE email per kid per day: homework, missing work, scorecard link ----
  // Saturday: sent with the first run (week-ahead plan). Other days: 4pm Eastern.
  const today = dayKey(new Date());
  const saturday = etWeekday() === 'Sat';
  const homework = (out.homework || []).filter(i => !/CLASS OF|Wheels|Advisory/i.test(i.course));
  const sorted = items => items.slice().sort((a, b) => new Date(a.due) - new Date(b.due));
  const addDays = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const status = i => i.noTurnIn ? 'check it is done' : i.status === 'todo' ? 'not turned in' : i.status === 'missing' ? 'MISSING' : 'turned in';
  const li = i => `<li>${i.status === 'todo' || i.status === 'missing' ? '☐' : '☑'} <b>${esc(i.course)}</b>: <a href="${esc(i.link)}">${esc(i.title)}</a> <span style="color:#666">(due ${esc(dayLabel(i.due))}, ${esc(status(i))})</span></li>`;
  const freshHomework = !out.errors.some(e => e.startsWith('Google Classroom:') || e.includes('not connected'));
  const ahead = { Fri: 3, Sat: 2 }[etWeekday()] || 1; // Fri/Sat look through Monday
  const nextDays = Array.from({ length: ahead }, (_, n) => addDays(today, n + 1));
  const dueNext = sorted(homework.filter(i => i.due && nextDays.includes(dayKey(i.due))));
  const label = ahead > 1 ? `through ${dayLabel(nextDays[nextDays.length - 1] + 'T12:00:00-05:00')}` : `tomorrow (${dayLabel(nextDays[0] + 'T12:00:00-05:00')})`;
  const dueWhen = saturday ? 'this week' : label;
  const due = saturday ? sorted(homework.filter(i => i.due && dayKey(i.due) >= today && dayKey(i.due) <= addDays(today, 7))) : dueNext;
  const missing = sorted(homework.filter(i => i.status === 'missing'));
  const key = `?key=${encodeURIComponent(config.dashboardKey)}`;
  const scorecardUrl = `${config.baseUrl}/kid/${kid.id}/scorecard${key}`;
  const dashUrl = `${config.baseUrl}/kid/${kid.id}${key}`;
  const sendNow = saturday ? out.lastDaily !== today : (etHour() >= 16 && out.lastDaily !== today);
  if (sendNow && (freshHomework || !kid.classroomOnly)) {
    const html = `<div style="font:15px -apple-system,Segoe UI,sans-serif;color:#1d1d1f;max-width:680px">
<h2 style="margin:0 0 12px">${esc(kid.name)}: homework due ${esc(dueWhen)}</h2>
${due.length ? `<ul>${due.map(li).join('')}</ul>` : '<p>Nothing due.</p>'}
<h3 style="color:${missing.length ? '#c0292b' : '#1f7a4d'}">Missing homework: ${missing.length}</h3>
${missing.length ? `<ul>${missing.map(li).join('')}</ul>` : '<p>Nothing missing.</p>'}
<p><a href="${scorecardUrl}" style="background:#1d1d1f;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Grade scorecard (updated)</a>
&nbsp; <a href="${dashUrl}">Full dashboard</a></p></div>`;
    await email(kidAlertEmails(kid), `${kid.name}: ${due.length} due ${dueWhen}, ${missing.length} missing`, html);
    out.lastDaily = today;
  }

  // 8pm: phone push only (no email) for work due tomorrow that is not turned in.
  if (!saturday && etHour() >= 20 && out.lastEveningCheck !== today) {
    const open = dueNext.filter(i => i.status === 'todo' && !i.noTurnIn);
    if (open.length) {
      await push(`${kid.name}: ${open.length} not turned in`, open.map(i => `${i.course}: ${i.title}`).join('\n').slice(0, 3500), dashUrl);
      out.recentAlerts = [{ at: new Date().toISOString(), text: `8pm check: ${open.length} not turned in, due ${label}` }, ...(out.recentAlerts || [])].slice(0, 50);
    }
    out.lastEveningCheck = today;
  }
  return out;
}

const running = new Map();
export async function runKidById(kidId) {
  const kid = config.kids.find(k => k.id === kidId);
  if (!kid) return false;
  if (running.has(kid.id)) return running.get(kid.id);
  const task = Promise.resolve().then(async () => {
    const prev = load(`state-${kid.id}`, {});
    const alertsSent = load(`alerts-${kid.id}`, {});
    const out = await runKid(kid, { [kid.id]: prev }, alertsSent);
    save(`state-${kid.id}`, out);
    save(`alerts-${kid.id}`, alertsSent);
    return true;
  }).catch(error => {
    console.error(kid.id, error);
    return false;
  }).finally(() => running.delete(kid.id));
  running.set(kid.id, task);
  return task;
}

export async function runAll() {
  let complete = true;
  for (const kid of config.kids) {
    if (!await runKidById(kid.id)) complete = false;
  }
  return complete;
}

export const kidState = kidId => load(`state-${kidId}`, null);
