import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blindAlias, shuffle, validOrder, validScore, scoredCount, allScored } from '../dist/blind.js';
import { DIMENSIONS } from '../dist/store.js';

test('匿名编号跨越 Z 且不引用候选名、模型名', () => {
  assert.deepEqual([-1,0,1,25,26,51,52,701,702].map(blindAlias), ['—','A','B','Z','AA','AZ','BA','ZZ','AAA']);
});
test('Fisher–Yates 不改变输入，三个候选的六种排列均可达', () => {
  const input=['sampleA','sampleB','sampleC'], outcomes=new Set();
  for(const a of [.01,.45,.88]) for(const b of [.01,.88]) {
    const draws=[a,b];
    const order=shuffle(input,()=>draws.shift());outcomes.add(order.join(','));
    assert.deepEqual([...order].sort(), input);
  }
  assert.equal(outcomes.size,6);assert.deepEqual(input,['sampleA','sampleB','sampleC']);
  assert.deepEqual(shuffle([],()=>0),[]);assert.deepEqual(shuffle(['one'],()=>0),['one']);
});
test('保存后的顺序跨加载复用；候选增删、替换及重复顺序均作废', () => {
  const samples=[{id:'x'}, {id:'y'}], order=['y','x'];
  assert.ok(validOrder(order, JSON.parse(JSON.stringify(samples))));
  for(const bad of [null,[],['x','x'],['x','other'],['x','y','z']])assert.equal(validOrder(bad,samples),false);
  assert.equal(validOrder(order,[...samples,{id:'z'}]),false);
  assert.equal(validOrder(order,[{id:'x'}]),false);
});
test('评分仅接受 1-5 的整数，评语不能替代尺度', () => {
  for(const n of [1,2,3,4,5])assert.ok(validScore(n));
  for(const n of [null,undefined,0,6,NaN,1.1,'4'])assert.equal(validScore(n),false);
  assert.equal(scoredCount({notes:'ok',lighting:0,composition:3}),1);
  assert.equal(scoredCount(undefined),0);
});
test('只有每张候选都有全套有效评分时才可揭晓，零样本也不可揭晓', () => {
  const full=Object.fromEntries(DIMENSIONS.map(({id})=>[id,3]));
  const samples=[{id:'a'},{id:'b'}];
  assert.equal(allScored({samples:[],ratings:{}}),false);
  assert.equal(allScored({samples,ratings:{a:full}}),false);
  assert.equal(allScored({samples,ratings:{a:full,b:{...full,color:6}}}),false);
  assert.equal(allScored({samples,ratings:{a:full,b:{...full,notes:'个人评分'}}}),true);
  assert.equal(scoredCount(full),6);
});
