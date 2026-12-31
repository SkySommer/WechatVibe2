const {test}=require("node:test");
const assert=require("node:assert/strict");
const radar={抽象程度:90,原创能力:80,传染能力:70,单位消息唐度:65,正经反差:60,精神内核:85};
function fixture(n=12){
 const members=Array.from({length:n},(_,i)=>({id:"u"+i,name:"测试昵称"+i}));
 const messages=members.flatMap((m,i)=>Array.from({length:i===n-1?1:10},(_,j)=>({
   id:m.id+"-message-"+j,user:m.id,time:new Date(2026,j%12,1,10).getTime(),
   text:i===n-1?"":`虚构行为${i}、样本${j}`,type:i===n-1?"图片":"文本",mentions:[]
 }))).sort((a,b)=>a.time-b.time);
 return {messages,members,progress(){}};
}
function result(data,value=radar){
 return {members:data.成员.map(row=>({member:row.编号,radar:value,evidence:[1]}))};
}

test("全体成员雷达：候选和总冠军原分复用，其余8人一批、低频也可评、无文本不造分",async()=>{
 const {supplementMemberRadars,memberRadarMap,needsMemberRadars}=await import("../chatui/plus/member-tang.js");
 const ctx=fixture();
 const champion={...radar,抽象程度:97};
 const annual={narrative:"保留正文",tang:{winner:"u0",radar:champion,candidateScores:[{user:"u0",radar:champion},{user:"u1",radar}]}};
 const checkpoint=[],calls=[];
 ctx.checkpoint=async(value,partial)=>checkpoint.push({value,partial});
 ctx.ask=async(key,instruction,data,opts)=>{
  assert.equal(key,"tang-members-v1");
  assert.equal(opts.force,false);
  assert.ok(instruction.includes("不重新评选"));
  assert.ok(!JSON.stringify(data).includes("测试昵称")&&!JSON.stringify(data).includes("u0-message"));
  assert.ok(data.成员.every(m=>m.样本.length<=8 && m.样本.length>0));
  assert.deepEqual(data.参照总冠军评分,champion);
  calls.push(data.成员.length);
  return result(data,{...radar,原创能力:55});
 };
 const value=await supplementMemberRadars(ctx,annual),map=memberRadarMap(value);
 assert.deepEqual(calls,[8,1]);
 assert.equal(map.size,12);
 assert.deepEqual(map.get("u0").radar,champion);
 assert.deepEqual(map.get("u1").radar,radar);
 assert.equal(map.get("u2").radar.原创能力,55);
 assert.ok(map.get("u11").insufficient);
 assert.deepEqual(value.tang,annual.tang);
 assert.equal(value.narrative,annual.narrative);
 assert.ok(checkpoint.every(x=>x.partial===false));
 assert.ok(!needsMemberRadars(ctx,value));
 ctx.ask=()=>{throw Error("no calls on complete cache");};
 assert.equal(await supplementMemberRadars(ctx,value),value);
});

test("中断、格式错误及重复编号：保留成功批次、缺项可单独补评、强制绕过坏结果缓存",async()=>{
 const {supplementMemberRadars,memberRadarMap,needsMemberRadars}=await import("../chatui/plus/member-tang.js");
 const ctx=fixture(12),annual={narrative:"完整年度正文",tang:{note:"未评选"}};
 let calls=0;
 ctx.ask=async(key,instruction,data)=>{
  calls++;
  if(calls===1)return {members:[{member:"成员1",radar,evidence:[1]},
    {member:"成员2",radar,evidence:[99]},
    {member:"成员3",radar,evidence:[1]},{member:"成员3",radar,evidence:[1]},
    {member:"成员99",radar,evidence:[1]}]};
  throw Error("网络断开");
 };
 const prev=await supplementMemberRadars(ctx,annual);
 assert.equal(prev.narrative,annual.narrative);
 assert.equal(memberRadarMap(prev).size,2); // one valid radar, one no-text member
 assert.ok(needsMemberRadars(ctx,prev));
 assert.ok(prev.memberRadars.failed.includes("u2"));
 ctx.ask=async(key,instruction,data,opts)=>{
  assert.equal(opts.force,true);
  return result(data);
 };
 const finished=await supplementMemberRadars(ctx,prev);
 assert.equal(memberRadarMap(finished).size,12);
 assert.ok(!needsMemberRadars(ctx,finished));
 assert.deepEqual(finished.memberRadars.failed,[]);
});
