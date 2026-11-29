import { reviewedEstimate, wheelerTerm } from './reviewed-estimate.js';
import { toLetter } from './grades.js';
import { currentReviewScores, currentReviewHomework } from './classroom-year.js';
import { syllabusEstimate, estimateSummary } from './syllabus-estimate.js';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = d => d ? new Date(d).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const fmtDay = d => d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' }) : '—';

function gradeClass(raw, T) {
  if (raw == null) return 'na';
  const p = Math.round(raw);
  if (p >= T) return 'ok';
  if (p >= 80) return 'warn';
  return 'bad';
}

function courseKey(name) {
  const key = String(name || '').split(' - ')[0].trim().toLowerCase();
  return key === 'math' ? 'mathematics' : key;
}

export function scorecardGrades(k) {
  const grades = (k.data?.grades || []).map(g => ({ ...g }));
  function course(name) {
    let g = grades.find(row => courseKey(row.course) === courseKey(name));
    if (!g) {
      g = { course: name };
      grades.push(g);
    }
    return g;
  }
  for (const mark of k.publishedReport?.marks || []) {
    course(mark.course).reportLetter ||= mark.grade;
  }
  const avg = k.publishedReport?.classroomAverage;
  if (avg && Number.isFinite(avg.percent)) {
    const g = course(avg.course);
    g.average = avg;
    if (g.grade == null && !g.letter) {
      g.grade = avg.percent;
      g.source = 'Google Classroom' + (avg.period ? ' · ' + avg.period : '');
    }
  }
  const imported = k.id === 'luke' && k.data?.classroomAt;
  const scores = imported
    ? (k.data.homework || []).filter(i => i.source === 'classroom' && i.score != null)
        .map(i => ({course:i.course, title:i.title, earned:i.score, possible:i.points ?? '—'}))
    : currentReviewScores(k.reviewedScores);
  for (const score of scores) {
    const g = course(score.course);
    (g.reviewedRows ||= []).push(score);
  }
  const term = wheelerTerm(new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'}));
  for (const g of grades) {
    if (k.id === 'luke' && g.average && g.average.period !== term && g.source?.startsWith('Google Classroom')) {
      g.grade = null; g.source = null;
    }
    g.estimate = syllabusEstimate(k.id, k.data || {}, g) || g.estimate;
    if (g.grade == null && (!g.letter || g.source?.endsWith('report card')) && k.id === 'luke' && k.reviewedScores && term) {
      g.estimate ||= reviewedEstimate(g, k.reviewedScores, term);
    }
    if (g.estimate?.percent != null) {
      g.grade = g.estimate.percent;
      g.source = g.estimate.method + ' · ' + g.estimate.scope;
      g.letter = toLetter(g.grade);
    } else if (g.grade != null && !g.letter) {
      g.letter = toLetter(g.grade);
    } else if (!g.letter && g.reportLetter) {
      g.letter = g.reportLetter;
      g.source = (k.publishedReport?.term || k.data?.reportTerm || '') + ' report card';
    }
  }
  return grades;
}

export function assignmentSummary(grades, threshold) {
  const term = wheelerTerm(new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'}));
  const scored = grades.flatMap(g => g.reviewedRows || []).filter(r => r.term === term && Number.isFinite(r.earned) && r.possible > 0);
  if (!scored.length) return '';
  const below = scored.filter(r => Math.round(r.earned * 100 / r.possible) < threshold).length;
  return term + ' assignments below an A: ' + below + ' of ' + scored.length + ' scored assignments.';
}

function scoreDetails(g, checked) {
  const rows = g.reviewedRows || [];
  const avg = g.average;
  if (!rows.length && !avg) return '';
  const weights = (avg?.weights || []).map(w => esc(w.name) + ' ' + esc(w.weight) + '%').join(' · ');
  return `<tr><td colspan="5"><details class="reviewed-scores"><summary>${esc(g.course.split(' - ')[0])} · ${rows.length} assignment scores</summary>
    ${avg ? `<p>Classroom average${avg.period ? ' for ' + esc(avg.period) : ''}: <b>${esc(avg.percent)}%</b> · checked ${esc(fmtDay(avg.at))}</p>` : ''}
    ${weights ? '<p>Grade calculation: ' + weights + '</p>' : ''}
    ${rows.length ? `<p class="muted">Google Classroom · checked ${esc(checked)}</p><table><tr><th>Assignment</th><th>Quarter</th><th>Score</th></tr>${rows.map(r => `<tr><td>${esc(r.title)}</td><td>${esc(r.term || '—')}</td><td>${esc(r.earned)}/${esc(r.possible)}</td></tr>`).join('')}</table>` : ''}
  </details></td></tr>`;
}

export function reviewedHomeworkHtml(review) {
  if (!review) return '<p>No saved Classroom homework review is available.</p>';
  const checked = currentReviewHomework(review);
  const due = value => /^\d{4}-\d{2}-\d{2}$/.test(value) ? fmtDay(value+'T12:00:00Z') : value;
  return '<p>Manually checked ' + esc(fmt(checked.at)) + ' Eastern. Statuses are from that review.</p>' +
    (checked.items.length ? '<ul>' + checked.items.map(i =>
      '<li><b>' + esc(due(i.due)) + ' · ' + esc(i.course) + '</b> · <a href="' + esc(i.link) + '">' +
      esc(i.title) + '</a> · ' + esc(i.status) + '</li>').join('') + '</ul>' : '<p>No dated items in the saved review.</p>');
}

function kidSection(k, T, refresh) {
  const d = k.data || {};
  const hw = (d.homework || []).filter(i => i.due && new Date(i.due) > Date.now() - 14 * 86400000)
    .sort((a, b) => new Date(a.due) - new Date(b.due));
  const counts = hw.reduce((m, i) => (m[i.status] = (m[i.status] || 0) + 1, m), {});
  const grades = scorecardGrades(k);
  const noMarks = grades.length > 0 && grades.every(g => g.grade == null && !g.letter);
  const waiting = !d.classroomAt && !hw.length;
  const manual = k.id === 'luke' && !d.classroomAt && Boolean(k.review || k.reviewedScores);
  const belowA = grades.filter(g => g.grade != null ? Math.round(g.grade) < T : /^(A-|[BCDF][+-]?)$/.test(g.letter || '')).length;

  return `<section id="${esc(k.id)}" class="kid">
  <div class="head"><h2>${esc(k.name)} <span class="sub">Grade ${esc(k.grade || '')}</span></h2>
    <div class="meta">${manual ? 'Classroom homework reviewed ' + esc(fmt(k.review?.at) || '—') + ' · Classroom scores reviewed ' + esc(k.reviewedScores?.checked || '—') : 'Homework updated ' + esc(fmt(d.classroomAt) || 'never')} · Blackbaud grades updated ${esc(fmt(d.gradesAt)) || 'never'}</div></div>
  ${refresh === 'failed' ? '<p role="status" class="banner err">Refresh did not finish for one or more students. Check the update times above.</p>' : ''}
  ${refresh === 'done' ? `<p role="status" class="banner">Refresh checked ${esc(fmt(d.lastRun))}. ${manual ? 'Showing the saved manual Classroom review.' : !k.connected ? 'Google Classroom is disconnected, so new Classroom scores and homework could not be pulled.' : (d.errors || []).some(e => e.startsWith('Google Classroom:')) ? 'Google Classroom could not be refreshed. See the error below.' : 'Google Classroom was checked for scores and homework.'} ${d.gradesAt ? 'Latest Blackbaud grade data: ' + esc(fmt(d.gradesAt)) + '.' : 'No Blackbaud grade upload is available.'}</p>` : ''}
  ${!k.connected && !manual ? `<div class="banner">Google Classroom isn't connected. <a class="btn" href="/connect/${esc(k.id)}">Connect ${esc(k.name)}'s Google account</a></div>` : ''}
  ${(d.errors || []).filter(e => !e.includes('not connected')).map(e => `<div class="banner err">${esc(e)}</div>`).join('')}

  <div class="tiles">
    <div class="tile"><div class="n ${belowA ? 'badt' : 'okt'}">${noMarks ? '—' : belowA}</div><div>classes below an A (latest available grade)</div></div>
    ${manual ? `<div class="tile"><div class="n">${(k.reviewedScores?.rows || []).length}</div><div>reviewed assignment scores</div></div>` : `<div class="tile"><div class="n ${counts.missing ? 'badt' : 'okt'}">${waiting ? '—' : counts.missing || 0}</div><div>missing</div></div>
    <div class="tile"><div class="n">${waiting ? '—' : counts.todo || 0}</div><div>to do</div></div>
    <div class="tile"><div class="n">${waiting ? '—' : (counts.submitted || 0) + (counts.late || 0)}</div><div>turned in (14 days)</div></div>`}
  </div>

  <h3>Grade scorecard</h3>
  ${k.id === 'luke' ? esc(assignmentSummary(grades,T)) : ''}
  ${k.publishedReport ? '<p class="muted">A dash means no current grade has been published. Tap a class’s assignment scores for details.</p>' : ''}
  ${noMarks ? `<p>Blackbaud synced ${grades.length} classes. Wheeler supplied no current marks for these classes.</p>` : ''}
  <table><tr><th>Class</th><th>Teacher</th><th>Current grade</th><th>Letter</th><th>${esc(k.publishedReport?.term || d.reportTerm || '')} report card</th></tr>
  ${grades.length ? grades.map(g => `<tr><td>${esc(g.course)}${g.source ? ` <span class="muted">(${esc(g.source)})</span>` : ''}</td><td>${esc(g.teacher)}</td>
    <td class="g ${gradeClass(g.grade, T)}">${g.grade != null ? esc(g.grade) + '% <span class="muted">→ ' + Math.round(g.grade) + '</span>' : '—'}</td><td class="g ${g.grade == null && g.letter ? (/^A\+?$/.test(g.letter) ? 'ok' : 'warn') : ''}">${esc(g.letter || '')}</td><td>${esc(g.reportLetter || '')}</td></tr>${g.estimate ? `<tr><td colspan="5">${esc(estimateSummary(g.estimate))} ${g.estimate.syllabus ? '<a href="' + esc(g.estimate.syllabus) + '">Course syllabus</a>' : ''}</td></tr>` : ''}${scoreDetails(g, d.classroomAt ? fmt(d.classroomAt) : k.reviewedScores?.checked)}`).join('')
    : '<tr><td colspan="5" class="muted">No grades pulled yet</td></tr>'}
  </table>

  ${manual ? `<h3>Reviewed Classroom homework</h3>${reviewedHomeworkHtml(k.review)}` : `<h3>Homework plan (next 2 weeks)</h3>
  <div class="plan">${(d.plan || []).length ? d.plan.map(day => `<div class="day"><div class="dl">${esc(day.label)}</div>
    ${day.items.map(i => `<div class="it"><a href="${esc(i.link)}" target="_blank">${esc(i.title)}</a><div class="muted">${esc(i.course)} · due ${esc(fmtDay(i.due))}</div></div>`).join('')}</div>`).join('')
    : (waiting ? '<p>Waiting for the first homework import.</p>' : '<p class="muted">Nothing scheduled</p>')}</div>

  <h3>Homework status</h3>
  <table><tr><th>Due</th><th>Class</th><th>Assignment</th><th>Status</th><th>Score</th></tr>
  ${hw.map(i => `<tr><td>${esc(fmtDay(i.due))}</td><td>${esc(i.course)}</td><td><a href="${esc(i.link)}" target="_blank">${esc(i.title)}</a></td>
    <td><span class="pill ${esc(i.status)}">${esc(i.status)}</span></td>
    <td class="g ${gradeClass(i.pct, T)}">${i.pct != null ? esc(i.pct) + '%' : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No homework pulled yet</td></tr>'}
  </table>`}

  <h3>Recent alerts</h3>
  <ul class="alerts">${(d.recentAlerts || []).slice(0, 15).map(a => `<li><span class="muted">${esc(fmt(a.at))}</span> ${esc(a.text)}</li>`).join('') || '<li class="muted">None</li>'}</ul>
  </section>`;
}

export function dashboardHtml(kids, T, only, refresh) {
  const shown = only ? kids.filter(k => k.id === only) : kids;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>School Tracker</title><style>
:root{--bg:#f7f6f3;--card:#fff;--ink:#1d1d1f;--mut:#6b6b70;--ok:#1f7a4d;--warn:#b26a00;--bad:#c0292b;--line:#e6e4df}
*{box-sizing:border-box}body{margin:0;font:15px/1.45 -apple-system,system-ui,Segoe UI,sans-serif;background:var(--bg);color:var(--ink)}
header{display:flex;gap:12px;align-items:center;padding:16px 24px;background:#fff;border-bottom:1px solid var(--line);position:sticky;top:0}
header h1{font-size:18px;margin:0 16px 0 0}nav a.on{background:#1d1d1f;color:#fff}nav a{padding:6px 12px;border-radius:20px;text-decoration:none;color:var(--ink);background:#eeece8;margin-right:6px}
form{margin-left:auto}button,.btn{background:#1d1d1f;color:#fff;border:0;border-radius:8px;padding:8px 14px;font:inherit;cursor:pointer;text-decoration:none}
main{max-width:1100px;margin:0 auto;padding:24px}.kid{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:24px;margin-bottom:28px}
h2{margin:0}.sub{font-weight:400;color:var(--mut);font-size:15px}.meta,.muted{color:var(--mut);font-size:13px}h3{margin:28px 0 10px}
.banner{background:#fff6e5;border:1px solid #f0d9a8;padding:12px;border-radius:10px;margin-top:14px}.banner.err{background:#fdecec;border-color:#f3c2c2}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:18px}.tile{border:1px solid var(--line);border-radius:12px;padding:14px}
.n{font-size:28px;font-weight:700}.okt{color:var(--ok)}.badt{color:var(--bad)}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line)}th{font-size:12px;text-transform:uppercase;color:var(--mut)}
.g{font-weight:700}.g.ok{color:var(--ok)}.g.warn{color:var(--warn)}.g.bad{color:var(--bad)}
.pill{padding:2px 8px;border-radius:10px;font-size:12px;background:#eee}.pill.missing{background:#fdecec;color:var(--bad)}.pill.late{background:#fff3e0;color:var(--warn)}
.pill.submitted{background:#e8f5ee;color:var(--ok)}.pill.todo{background:#eef2fb;color:#2c4a8a}
.reviewed-scores summary{cursor:pointer;padding:10px 0;font-weight:600}.reviewed-scores td:last-child{white-space:nowrap}.plan{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}.day{border:1px solid var(--line);border-radius:10px;padding:10px}
.dl{font-weight:700;margin-bottom:6px}.it{margin-bottom:8px}.it a{color:var(--ink)}.alerts{padding-left:18px}
@media(max-width:700px){.tiles{grid-template-columns:repeat(2,1fr)}}
</style></head><body>
<header><h1>School Tracker</h1><nav><a href="/" class="${only ? '' : 'on'}">All</a>${kids.map(k => `<a href="/kid/${esc(k.id)}" class="${only === k.id ? 'on' : ''}">${esc(k.name)}</a>`).join('')}</nav>
<form method="post" onsubmit="this.querySelector('button').disabled=true;this.querySelector('button').textContent='Checking…'" action="${only ? `/run/${esc(only)}` : '/run'}"><button>Refresh ${only ? esc(shown[0]?.name || '') : 'all'} now</button></form></header>
<main>${shown.map(k => kidSection(k, T, refresh)).join('') || '<p>No kids configured. Add them to kids.json.</p>'}
<p class="muted">Grades round to the nearest whole percent (.5 rounds up). Alerts fire for anything that rounds below ${T}% and for missing work.</p></main></body></html>`;
}
