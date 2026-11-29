// Estimated grade for a Blackbaud class that has no running grade yet.
// Built from the class's Google Classroom work: scored work, plus missing work counted as 0.
// Weights come from the syllabus (kids.json "syllabi"), else the teacher's Classroom grade
// categories, else total points. Runs on every tracker run.
import { syllabusEstimate } from './syllabus-estimate.js';
import { toLetter } from './grades.js';

const base = n => String(n || '').replace(/\s*-\s*[A-Z]\s*\([A-Z]\)\s*$/, '').replace(/\s*-\s*\d+$/, '').trim().toLowerCase();
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function classroomCourseFor(kid, course, items) {
  const b = base(course);
  const map = Object.entries(kid.classroomMatch || {}).find(([k]) => k.toLowerCase() === b)?.[1];
  const names = [...new Set(items.map(i => i.course))];
  if (map) return names.find(n => norm(n).startsWith(norm(map))) || null;
  return names.find(n => norm(n).startsWith(norm(b))) || names.find(n => norm(b).startsWith(norm(n).split(' ').slice(0, 2).join(' '))) || null;
}

function weightsFor(kid, course, info) {
  const s = Object.entries(kid.syllabi || {}).find(([k]) => k.toLowerCase() === base(course))?.[1];
  if (s?.categories?.length) return { kind: 'Syllabus weights', url: s.url || null, cats: s.categories.map(c => ({ name: c.name, weight: c.weight, labels: (c.labels || [c.name]).map(x => x.toLowerCase()) })) };
  if (info?.calculationType === 'WEIGHTED_CATEGORIES' && info.categories?.some(c => c.weight)) {
    return { kind: 'Classroom category weights', url: null, cats: info.categories.filter(c => c.weight).map(c => ({ id: c.id, name: c.name, weight: c.weight, labels: [String(c.name).toLowerCase()] })) };
  }
  return { kind: 'Total points', url: null, cats: null };
}

function calc(rows, w) {
  if (!rows.length) return null;
  if (!w.cats) {
    const e = rows.reduce((n, r) => n + r.earned, 0), p = rows.reduce((n, r) => n + r.possible, 0);
    return p ? 100 * e / p : null;
  }
  let acc = 0, wsum = 0;
  for (const c of w.cats) {
    const inCat = rows.filter(r => (c.id && r.category === c.id) || c.labels.includes(String(r.categoryName || '').toLowerCase()));
    const p = inCat.reduce((n, r) => n + r.possible, 0);
    if (!p) continue;
    acc += c.weight * inCat.reduce((n, r) => n + r.earned, 0) / p; wsum += c.weight;
  }
  if (!wsum) { // no work matched a category: fall back to total points
    const e = rows.reduce((n, r) => n + r.earned, 0), p = rows.reduce((n, r) => n + r.possible, 0);
    return p ? 100 * e / p : null;
  }
  return 100 * acc / wsum;
}

export function applyWorkEstimates(kid, out) {
  const items = (out.homework || []).filter(i => i.source === 'classroom' || i.courseId);
  for (const g of out.grades || []) {
    if (g.grade != null) continue;
    if (syllabusEstimate(kid.id, out, g)) continue; // a hand-checked course policy already covers it
    const cname = classroomCourseFor(kid, g.course, items);
    if (!cname) continue;
    const mine = items.filter(i => i.course === cname && i.points > 0);
    const graded = mine.filter(i => i.score != null).map(i => ({ ...i, earned: i.score, possible: i.points }));
    const missing = mine.filter(i => i.score == null && i.status === 'missing').map(i => ({ ...i, earned: 0, possible: i.points }));
    const turnedIn = mine.filter(i => i.score == null && ['submitted', 'late'].includes(i.status)).length;
    if (!graded.length) continue;
    const info = (out.classroomCourses || {})[mine[0]?.courseId];
    const w = weightsFor(kid, g.course, info);
    const now = calc(graded, w), ifZero = calc([...graded, ...missing], w);
    if (now == null) continue;
    const pct = Number(now.toFixed(2)), worst = ifZero == null ? null : Number(ifZero.toFixed(2));
    g.grade = pct;
    g.letter = toLetter(pct);
    g.estimate = {
      method: 'Estimated (' + w.kind + ')', scope: 'Classroom: ' + cname, syllabus: w.url, percent: pct, ifMissingZero: worst,
      pointsSummary: graded.length + ' graded' + (turnedIn ? ', ' + turnedIn + ' turned in awaiting a score' : '') +
        (missing.length ? ', ' + missing.length + ' missing; if missing work stays at 0: ' + worst + '%' : ', nothing missing'),
    };
    g.source = g.estimate.method + ' · ' + g.estimate.pointsSummary;
  }
}
