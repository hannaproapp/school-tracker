// A course policy applies only to its verified school year and sections.
const policies = [{
  kid: 'leo', year: '2026 - 2027', section: 'Physics - A (A)', classroomId: '876835931049',
  syllabus: 'https://docs.google.com/document/d/16d9fo6geRkw1bZTE3HNU1UkItT30C2YKaCTT7E1MQKw/edit',
  categories: [
    { name: 'Homework', weight: 20, labels: ['homework', 'hw'] },
    { name: 'Assessments', weight: 40, labels: ['assessment', 'assessments', 'test', 'tests', 'quiz', 'quizzes', 'tests and quizzes'] },
    { name: 'Labs', weight: 40, labels: ['lab', 'labs', 'project', 'projects', 'lab report'] },
  ],
}];

export function syllabusEstimate(kid, state, course) {
  const policy = policies.find(p => p.kid === kid && p.year === state.schoolYear && p.section === course.course);
  if (!policy || course.grade != null || (course.letter && !course.source?.endsWith('report card'))) return null;
  const bb = (course.assignments || []).filter(a => a.points != null || a.pct != null);
  const rows = bb.length ? bb : (state.homework || [])
    .filter(i => i.source === 'classroom' && String(i.courseId) === policy.classroomId && i.score != null)
    .map(i => ({ title: i.title, type: i.categoryName, points: i.score, max: i.points }));
  const groups = policy.categories.map(c => ({ ...c, earned: 0, possible: 0, count: 0 }));
  const unresolved = [];
  for (const row of rows) {
    const label = String(row.type || '').trim().toLowerCase();
    let matches = groups.filter(g => g.labels.includes(label));
    if (!label) {
      const title = String(row.title || '').toLowerCase();
      if (!/\b(corrections?|review|practice|reflection|prep)\b/.test(title)) {
        const words = title.match(/[a-z]+/g) || [];
        matches = groups.filter(g => g.labels.some(word => words.includes(word)));
      }
    }
    if (matches.length !== 1 || !Number.isFinite(row.points) || !Number.isFinite(row.max) || row.max <= 0) {
      unresolved.push(row.title || 'Unnamed assignment');
      continue;
    }
    const group = matches[0];
    group.earned += row.points;
    group.possible += row.max;
    group.count++;
  }
  const complete = groups.every(g => g.count) && !unresolved.length;
  return {
    syllabus: policy.syllabus, scope: bb.length ? 'Blackbaud marking period' : 'Classroom course to date',
    groups, unresolved, percent: complete ? Number(groups.reduce((n,g) => n + g.weight * g.earned / g.possible, 0).toFixed(2)) : null,
  };
}

export function estimateSummary(e) {
  const totals = e.groups.map(g => g.name + ' (' + g.weight + '%): ' + (g.count ? g.earned + '/' + g.possible : 'awaiting scores'));
  return ['Syllabus estimate · ' + e.scope + ': ' + (e.percent == null ? 'pending' : e.percent + '%'),
    ...totals, 'Uses earned / possible points within each category.',
    ...(e.unresolved.length ? ['Needs category or points: ' + e.unresolved.join(', ')] : [])].join(' · ');
}
