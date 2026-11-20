export function classroomYear(now = new Date()) {
  const local = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric' }).formatToParts(now);
  const part = type => Number(local.find(p => p.type === type).value);
  const start = part('year') - Number(part('month') < 7);
  const cutoff = Date.parse(start + '-07-01T00:00:00-04:00');
  function currentCourse(course) {
    const label = (course.name || '') + ' ' + (course.section || '');
    for (const match of label.matchAll(/\b(?:20)?(\d{2})['’]?\s*[-–—/]\s*['’]?(?:20)?(\d{2})\b/g)) {
      const first = 2000 + Number(match[1]);
      if (first + 1 === 2000 + Number(match[2])) return first === start;
    }
    return true;
  }
  return { start, currentCourse, currentItem: (due, created) => {
    const date = Date.parse(due || created);
    return Number.isFinite(date) && date >= cutoff && date < Date.parse((start + 1) + '-07-01T00:00:00-04:00');
  } };
}

// The November review predates per-item year metadata. These are Luke's verified grade-seven courses.
const reviewedCourses = new Set(['English', 'French', 'History', 'Mathematics', 'Science']);
export function currentReviewScores(review, year = classroomYear()) {
  return (review?.rows || []).filter(row => {
    if (!year.currentCourse({name: row.course})) return false;
    if (row.due || row.created) return year.currentItem(row.due, row.created);
    if (row.schoolYearStart != null) return row.schoolYearStart === year.start;
    return review.checked === '2026-11-13' && year.start === 2026 && reviewedCourses.has(row.course);
  });
}

export function currentReviewHomework(review, year = classroomYear()) {
  if (!review) return null;
  const items = review.items.filter(item => {
    if (!year.currentCourse({name: item.course})) return false;
    if (/\b\d{4}\b/.test(item.due)) return year.currentItem(item.due);
    if (item.due === 'No due date' && item.created) return year.currentItem(null, item.created);
    const legacy = String(review.at).startsWith('2026-11-10') && year.start === 2026;
    if (!legacy && item.schoolYearStart !== year.start) return false;
    const short = item.due.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b/);
    if (!short) return false;
    const spring = ['Jan','Feb','Mar','Apr','May','Jun'].includes(short[1]);
    return year.currentItem(short[1] + ' ' + short[2] + ', ' + (year.start + Number(spring)) + ' 12:00:00 GMT');
  });
  return { ...review, items };
}
