const chinesePolicy = {
  kid: 'leo', year: '2026 - 2027', section: 'Chinese 2 - D (D)', classroomId: '871875884700',
  syllabus: 'https://docs.google.com/document/d/1wWmxTjfNpRjUIPFRl7DLCqQmBfyCV2Ug_qOsShD59x8/edit',
  categories: [
    {name:'Assessments', weight:65, labels:['tests and quizzes']},
    {name:'Homework', weight:25, labels:['homework']},
    {name:'In-class work', weight:10, labels:['in-class work']},
  ],
};
// Some student API responses omit the teacher's category. These exact titles were checked in Classroom.
const chineseCategories = new Map(Object.entries({
  'Tests and Quizzes': ['TEST on Lesson 7 - with Speaking','Matching Quiz on 7.1 and 7.2 (English and Characters)','Quiz on 7.1','7.1 Vocabulary Matching Quiz','TEST on Lesson 6 - with SPEAKING','Quiz on 6.1'],
  'Homework': ['6.1 Correct the Mistakes Worksheet','7.2 Worksheet 3','7.2 worksheet 2','7.2 Worksheet 1 - with AUDIO','Descriptive Complements and 7.1 Grammar Review Sheet','7.1 Worksheet 4','7.1 worksheet 3','7.1 Worksheet 2','Read 7.1 Dialogue and write a summary','6.2 Grammar Worksheet','6.2 Worksheet 2','6.2 Worksheet 1 AND Audio Recording','Fill in the Blank Sentences','Workbook pages 106-108 exercises A and B (Reading Comprehension)','Scrambled Sentences Worksheet for 6.1 AND Edit/Subtitle video for BTSN','6.1 Worksheet 4','6.1 Worksheet 3','6.1 Worksheet 1（audio）'],
  'In-Class Work': ['BTSN VIDEO UPLOAD','BTSN Dialogue Script - In Class Work'],
}).flatMap(([category,titles]) => titles.map(title => [title, category])));
// A course policy applies only to its verified school year and sections.
const policies = [chinesePolicy, {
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
    .map(i => ({ title: i.title, type: i.categoryName || (policy === chinesePolicy && chineseCategories.get(i.title.trim())) || null, points: i.score, max: i.points }));
  const groups = policy.categories.map(c => ({ ...c, earned: 0, possible: 0, count: 0 }));
  const unresolved = [];
  for (const row of rows) {
    const label = String(row.type || '').trim().toLowerCase();
    let matches = groups.filter(g => g.labels.includes(label));
    if (!label && policy !== chinesePolicy) {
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
  const counted = rows.filter(r => Number.isFinite(r.points) && Number.isFinite(r.max) && r.max > 0);
  const points = counted.reduce((n,r) => n+r.points,0), max = counted.reduce((n,r) => n+r.max,0);
  const fallback = !complete && policy === chinesePolicy && max > 0;
  return {
    method: fallback ? 'Posted-points estimate (category coverage incomplete)' : 'Syllabus estimate',
    details: counted.map(r => ({title:r.title,earned:r.points,possible:r.max})),
    syllabus: policy.syllabus, scope: bb.length ? 'Blackbaud marking period' : 'Classroom course to date',
    groups, unresolved, percent: complete ? Number(groups.reduce((n,g) => n + g.weight * g.earned / g.possible, 0).toFixed(2)) : fallback ? Number((100*points/max).toFixed(2)) : null,
  };
}

export function estimateSummary(e) {
  if (e.pointsSummary) return e.method + ' · ' + e.scope + ' · ' + e.pointsSummary;
  const totals = e.groups.map(g => g.name + ' (' + g.weight + '%): ' + (g.count ? g.earned + '/' + g.possible : 'awaiting scores'));
  return [(e.method || 'Syllabus estimate') + ' · ' + e.scope + ': ' + (e.percent == null ? 'pending' : e.percent + '%'),
    ...totals, 'Uses earned / possible points within each category.',
    ...(e.unresolved.length ? ['Needs category or points: ' + e.unresolved.join(', ')] : [])].join(' · ');
}
