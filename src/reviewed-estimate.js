export function reviewedEstimate(g, review, term) {
  const rows = (g.reviewedRows || []).filter(r => r.term === term && Number.isFinite(r.earned) && r.possible > 0);
  if (!rows.length) return null;
  const scope = term + ' · checked ' + review.checked;
  const weights = {Homework:20,Classwork:20,Projects:20,Writing:30,Tests:10};
  if (g.course.split(' - ')[0] === 'English' && rows.every(r => Object.hasOwn(weights,r.category))) {
    const groups = Object.entries(weights).map(([name,weight]) => {
      const entries = rows.filter(r => r.category === name);
      return {name,weight,count:entries.length,earned:entries.reduce((n,r)=>n+r.earned,0),possible:entries.reduce((n,r)=>n+r.possible,0)};
    });
    const active = groups.filter(c => c.count), coverage = active.reduce((n,c)=>n+c.weight,0);
    return {method:'Syllabus estimate using scored categories ('+coverage+'% of course weight)',scope,groups,unresolved:[],
      syllabus:'https://drive.google.com/file/d/1-XDjZbWrt1mmQOz65NSV3Jb5Pf3r6LaL/view',
      percent:Number((active.reduce((n,c)=>n+c.weight*c.earned/c.possible,0)*100/coverage).toFixed(2))};
  }
  const earned = rows.reduce((n,r)=>n+r.earned,0), possible = rows.reduce((n,r)=>n+r.possible,0);
  return {method:'Posted-points estimate',scope,pointsSummary:rows.length+' scored assignment(s), '+earned+'/'+possible+' points',
    percent:Number((100*earned/possible).toFixed(2))};
}

export function wheelerTerm(day) {
  if (day < '2026-08-31' || day > '2027-06-02') return null;
  if (day <= '2026-10-26') return 'Q1';
  if (day <= '2027-01-22') return 'Q2';
  if (day <= '2027-04-06') return 'Q3';
  return 'Q4';
}
