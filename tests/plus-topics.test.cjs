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

test("分批保留上下文，成员筛选后趋势与总数一致",async()=>{
  const {analyze,summarize}=await lib;
  const chunks=[];
  const ai=await analyze({messages,progress(){},async ask(key,instruction,data){
    chunks.push(data);
    const ids=data.消息.map(m=>m.编号);
    return {topics:[{name:"生活",ids}],events:[{title:"聚餐",summary:"讨论",ids,quote:1}]};
  }});
  assert.equal(chunks.length,2);
  assert.equal(chunks[1].前文.length,5);
  assert.equal(chunks[1].消息.length,3);
  assert.equal(Object.keys(ai.labels).length,51);
  const s=summarize(messages,ai,"a");
  assert.equal(s.total,25);
  assert.equal(s.topics[0].bins.reduce((a,b)=>a+b),25);
  assert.equal(s.events.length,1);
  assert.equal(s.events[0].source.user,"a");
  assert.equal(s.events[0].participants.size,1);
});

function replay(rows, prior, requests, force=false) {
  return lib.then(({analyze})=>analyze({
    messages:rows,ai:{topics:prior},force,progress(){},
    async ask(key,instruction,data) {
      requests.push(data);
      const ids=data.消息.map(m=>m.编号);
      return {topics:[{name:"饮食",ids}],events:[{title:"聚餐",summary:"选餐馆",ids,quote:1}]};
    }
  }));
}

test("缓存部分末批后，只发送新增内容及必要上下文，旧消息的真实引用保留",async()=>{
  const rows=messages.map((m,i)=>({...m,text:"消息"+i,emotion:"愉快",intent:"问候"}));
  const requests=[];
  const before=await replay(rows.slice(0,50),null,requests);
  assert.deepEqual(requests.map(r=>r.消息.length),[48,2]);
  const cached=JSON.parse(JSON.stringify(before));
  const unchanged=await replay(rows.slice(0,50),cached,requests);
  assert.equal(requests.length,2);
  assert.deepEqual(unchanged,before);
  const result=await replay(rows,cached,requests);
  assert.equal(requests.length,3);
  const tail=requests.at(-1);
  assert.deepEqual(tail.消息.map(m=>m.内容),["消息50"]);
  assert.equal(tail.消息[0].情绪,"愉快");
  assert.equal(tail.消息[0].意图,"问候");
  assert.deepEqual(tail.前文.map(m=>m.内容),["消息45","消息46","消息47","消息48","消息49"]);
  assert.ok(tail.前文.every(m=>m.话题==="饮食" && !m.编号));
  assert.deepEqual(tail.近期事件,["聚餐"]);
  assert.deepEqual(result.events[0].ids,rows.map(m=>m.id));
  assert.equal(result.events[0].quote,"m0");
  assert.equal(Object.keys(result.labels).length,rows.length);
  assert.equal(cached.events[0].ids.length,50);
  await replay(rows,result,requests,true);
  assert.deepEqual(requests.slice(-2).map(r=>r.消息.length),[48,3]);
});

test("单条事件跨次分析合并，长时间间隔后不发送过期上下文",async()=>{
  const requests=[];
  const start=await replay(messages.slice(0,1),undefined,requests);
  assert.equal(start.events.length,0);
  const pair=await replay(messages.slice(0,2),start,requests);
  assert.deepEqual(pair.events[0].ids,["m0","m1"]);
  const rows=[...messages.slice(0,2),{...messages[2],time:7200000}];
  const late=await replay(rows,pair,requests);
  assert.deepEqual(requests.at(-1).前文,[]);
  assert.deepEqual(requests.at(-1).近期事件,[]);
  assert.equal(late.events[0].ids.length,2);
});

test("缓存孤立记录与无效引用安全处理，缺失标签仅补对应消息",async()=>{
  const requests=[];
  const prior={
    labels:{m0:"未分类",m1:"饮食",m3:"生活",m4:"生活",gone:"其他"},
    events:[
      {title:"旧事件",summary:"不再可见",ids:["gone","m0"]},
      {title:"仍有效",summary:"近况",ids:["m4","m3","m3"],quote:"gone"}
    ]
  };
  const result=await replay(messages.slice(0,5),prior,requests);
  assert.equal(requests.length,1);
  assert.equal(requests[0].消息.length,1);
  assert.deepEqual({...result.labels},{m0:"未分类",m1:"饮食",m2:"饮食",m3:"生活",m4:"生活"});
  assert.equal(result.events.length,1);
  assert.deepEqual(result.events[0].ids,["m3","m4"]);
  assert.equal(result.events[0].quote,"m3");
});
