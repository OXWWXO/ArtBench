import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jury} from '../dist/jury.js';
import {DIMENSIONS} from '../dist/store.js';
const report={type:'ArtBench evaluation',version:1,revealed:true,title:'test',rows:['A','B'].map((model,i)=>({model,name:model,scores:Object.fromEntries(DIMENSIONS.map(d=>[d.id,i+1]))}))};
test('match judges by asset and preserve rank',()=>{
 const [g]=jury([report,{...report,rows:report.rows.slice().reverse()}]);
 assert.equal(g.agreement,1);
 assert.equal(g.rows[0].model,'B');
 assert.deepEqual(g.rows[0].interval,[1,1]);
 assert.throws(()=>jury([{...report,revealed:false}]));
});
