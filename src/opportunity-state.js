// The order of the opportunities list: what can be applied for first, closed last.
const RANK={'مفتوح':0,'موسمي':1,'يحتاج تحقق':2,'مغلق':3};

/** 0 suits Qalbi, 1 its region needs checking, 2 another field, 3 leaves Riyadh out. Team-recorded items have no fitPriority: 0. */
export function suitability(item) {
  if(item.regionFit?.out)return 3;
  if((item.fitPriority??0)>2)return 2;
  return item.regionFit?.hint?1:0;
}
/** Inside a state: what suits Qalbi, then the nearest deadline (closed ones: the latest first). */
export function compareOpportunities(a,b) {
  const state=(RANK[a.state]??2)-(RANK[b.state]??2);
  if(state)return state;
  const x=a.item.deadline||'',y=b.item.deadline||'';
  const byDate=x&&y?(a.state==='مغلق'?y.localeCompare(x):x.localeCompare(y)):x?-1:y?1:0;
  if(a.state==='مغلق'&&byDate)return byDate;
  return suitability(a.item)-suitability(b.item)||byDate||(a.item.fitPriority||99)-(b.item.fitPriority||99)||String(a.item.title||'').localeCompare(String(b.item.title||''),'ar');
}

/** What the card says beside a closing date the radar converted from Hijri. */
export const hijriNote=words=>`محوّل من ${words} بتقويم أم القرى، وقد يختلف يومًا عن موعد الجهة.`;
