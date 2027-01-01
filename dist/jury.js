// Each file is one independent judge. Align by model and asset, not shuffled aliases.
import { DIMENSIONS } from './store.js';
export function jury(reports) {
  if(!reports.length||reports.length>40) throw Error();
  const tasks=new Map();
  for(const report of reports){
    if(report.type!=='ArtBench evaluation'||report.version!==1||!report.revealed||
      !Array.isArray(report.rows)||report.rows.length<2||report.rows.length>200)throw Error();
    const key=JSON.stringify([report.title,report.prompt]);
    const entries=new Map();
    for(const r of report.rows){
      if(typeof r.model!=='string'||!r.model.trim()||typeof r.name!=='string'||!r.name.trim())throw Error();
      const id=JSON.stringify([r.model,r.name,r.samplePrompt]);
      const scores=DIMENSIONS.map(d=>r.scores[d.id]);
      if(entries.has(id)||scores.some(x=>!Number.isInteger(x)||x<1||x>5))throw Error();
      entries.set(id,{model:r.model,scores});
    }
    const group=tasks.get(key)||[];
    if(group.length && (entries.size!==group[0].size||[...entries.keys()].some(id=>!group[0].has(id))))throw Error();
    group.push(entries);tasks.set(key,group);
  }
  return [...tasks].map(([key,group])=>{
    const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
    const models=new Map();
    let pairs=0, close=0;
    for(const [id,r] of group[0]){
      if(!models.has(r.model))models.set(r.model,group.map(()=>[]));
      group.forEach((g,i)=>{
        const scores=g.get(id).scores;
        models.get(r.model)[i].push(scores);
        for(let j=0;j<i;j++)scores.forEach((v,k)=>{
          pairs++;if(Math.abs(v-group[j].get(id).scores[k])<=1)close++;
        });
      });
    }
    const rows=[...models].map(([model,judges])=>{
      const means=judges.map(j=>avg(j.flat()));
      return {model,means,mean:avg(means),ranks:[],axes:DIMENSIONS.map((_,i)=>avg(judges.flat().map(s=>s[i])))};
    });
    // Resample whole judges so paired scores stay together. Fixed seed for reproducibility.
    let seed=408;
    for(let n=0;group.length>1&&n<500;n++){
      const sample=group.map(()=>Math.floor(((seed=(1664525*seed+1013904223)>>>0)/4294967296)*group.length));
      const totals=rows.map(r=>avg(sample.map(i=>r.means[i])));
      const sorted=totals.slice().sort((a,b)=>b-a);
      const rank=new Map(sorted.map((t,i)=>[t,i+1]).reverse());
      rows.forEach((r,i)=>r.ranks.push(rank.get(totals[i])));
    }
    for(const r of rows){
      r.ranks.sort((a,b)=>a-b);
      r.interval=r.ranks.length?[r.ranks[12],r.ranks[487]]:null;
    }
    return {task:JSON.parse(key)[0],judges:group.length,agreement:pairs?close/pairs:null,rows:rows.sort((a,b)=>b.mean-a.mean)};
  });
}
