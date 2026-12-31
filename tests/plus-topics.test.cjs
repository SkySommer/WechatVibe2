const test = require("node:test");
const assert = require("node:assert/strict");
const lib = import("../chatui/plus/topics.js");
const messages = Array.from({length:51}, (_,i)=>({id:"m"+i,time:i*60000,user:i%2?"a":"b",text:"聚餐 电影"}));

test("话题去重、无效编号和缺失归类、真实引用",async()=>{
  const {parseBatch,summarize}=await lib;
  const rows=messages.slice(0,3);
  const ai=parseBatch({topics:[{name:"饮食",ids:[1,1,2,9]},{name:"其他",ids:[2]}],
    events:[{title:"聚餐",summary:"吃饭",ids:[2,1,1,9],quote:3}]},rows);
  assert.deepEqual({...ai.labels},{m0:"饮食",m1:"饮食",m2:"未分类"});
  const s=summarize(rows,ai);
  assert.deepEqual(s.topics.map(t=>t.list.length),[2,1]);
  assert.equal(s.events[0].source.id,"m0");
  assert.equal(s.events[0].duration,60000);
  assert.equal(s.events[0].participants.size,2);
  assert.equal(s.terms.get("聚餐"),3);
  assert.throws(()=>parseBatch({},rows));
});

test("字符串编号与前后缀文本同样可解析",async()=>{
  const {parseBatch}=await lib;
  const rows=messages.slice(0,3);
  const ai=parseBatch({topics:[{name:"饮食",ids:["1","3"]}],events:[{title:"聚餐",summary:"吃饭",ids:["2"],quote:"2"}]},rows);
  assert.deepEqual({...ai.labels},{m0:"饮食",m2:"饮食",m1:"未分类"});
  assert.equal(ai.events[0].ids[0],"m1");
  assert.equal(ai.events[0].quote,"m1");
});

test("分批保留上下文，成员筛选后趋势与总数一致",async()=>{
  const {analyze,summarize}=await lib;
  const extended=messages.concat(Array.from({length:69},(_,i)=>({
    id:"x"+i,time:(51+i)*60000,user:(51+i)%2?"a":"b",text:"聚餐 电影"})));
  const chunks=[];
  const ai=await analyze({messages:extended,progress(){},async ask(key,instruction,data){
    chunks.push(data);
    const ids=data.消息.map(m=>m.编号);
    return {topics:[{name:"生活",ids}],events:[{title:"聚餐",summary:"讨论",ids,quote:1}]};
  }});
  assert.equal(chunks.length,2);
  assert.equal(chunks[0].消息.length,96);
  assert.equal(chunks[1].前文.length,5);
  assert.equal(chunks[1].消息.length,24);
  assert.equal(Object.keys(ai.labels).length,120);
  const s=summarize(extended,ai,"a");
  assert.equal(s.total,60);
  assert.equal(s.topics[0].bins.reduce((a,b)=>a+b),60);
  assert.equal(s.events.length,1);
  assert.equal(s.events[0].source.user,"a");
  assert.equal(s.events[0].participants.size,1);
});

test("被服务持续拒绝的批次跳过不阻断，非服务类错误照常中止",async()=>{
  const {analyze}=await lib;
  const extended=messages.concat(Array.from({length:69},(_,i)=>({
    id:"x"+i,time:(51+i)*60000,user:(51+i)%2?"a":"b",text:"聚餐 电影"})));
  const rejected=Object.assign(new Error("provider-error: 服务返回 HTTP 400"),
    {serverMessage:"provider-error: 服务返回 HTTP 400"});
  const seen=[];
  const ai=await analyze({messages:extended,progress(){},async ask(key,instruction,data){
    seen.push(data.消息.length);
    if (seen.length===1) throw rejected;
    const ids=data.消息.map(m=>m.编号);
    return {topics:[{name:"生活",ids}],events:[]};
  }});
  assert.deepEqual(seen,[96,24]);
  assert.equal(Object.keys(ai.labels).length,24);
  let consecutiveFailures=0;
  const large=extended.concat(Array.from({length:180},(_,i)=>({
    id:"y"+i,time:(120+i)*60000,user:i%2?"a":"b",text:"聚餐 电影"})));
  await assert.rejects(analyze({messages:large,progress(){},async ask(){
    consecutiveFailures++;
    throw rejected;
  }}),/provider-error/);
  assert.equal(consecutiveFailures,3);
});
