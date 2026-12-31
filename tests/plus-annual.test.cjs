const {test} = require("node:test")
const assert = require("node:assert/strict")
const annual = import("../chatui/plus/annual.js")

function fixture() {
  const messages = []
  // 2026-01 与 2026-03 两个月，跨月不混桶；含一条被回复、一条被@、一条链接。
  const rows = [
    ["a",new Date(2026,0,3,9,0).getTime(),"今天上线新版本，大家冲了","文本"],
    ["b",new Date(2026,0,3,9,1).getTime(),"冲！","文本"],
    ["a",new Date(2026,0,10,22,30).getTime(),"@乙 明天记得带设备 @乙","文本"],
    ["b",new Date(2026,2,2,14,0).getTime(),"三月了，季度目标立起来","文本"],
    ["a",new Date(2026,2,2,14,2).getTime(),"先立个_FLAG","文本"],
    ["b",new Date(2026,2,20,3,15).getTime(),"https://example.com/night","链接"],
  ]
  for (const [user,time,text,type] of rows) messages.push({id:String(messages.length),user,time,text,type,
    reply:user==="a"&&text==="冲！"?"a":undefined,mentions:text.includes("@乙")?["b"]:[]})
  return {messages,members:[{id:"a",name:"甲"},{id:"b",name:"乙"}],ai:{},progress(){}}
}

test("年度概览：跨月分桶、活跃天数、时段与月均不混年",async()=>{
  const {overviewOf} = await annual
  const stats = overviewOf(fixture().messages)
  assert.equal(stats.消息总量,6)
  assert.equal(stats.活跃成员,2)
  assert.equal(stats.活跃天数,4)
  assert.deepEqual(stats.各月.map(x=>x.month),["2026-01","2026-03"])
  assert.deepEqual(stats.各月.map(x=>x.n),[3,3])
  assert.match(stats.最活跃时段,/ 时$/)
  assert.equal(stats.月均,3)
})

test("年度分析：逐月小结+全年综合，模型只见成员编号与编号样本",async()=>{
  const {analyze} = await annual
  const ctx = fixture()
  const calls = []
  const checkpoints = []
  ctx.checkpoint = async value => checkpoints.push(value)
  ctx.ask = async(key,instruction,data)=>{
    calls.push({key,data})
    if (key==="annual-month-v1") return {summary:`${data.月份} 小结：群内讨论了 ${data.样本.length} 个片段。`}
    return {narrative:"全年总结长文。",
      events:[{title:"版本上线",summary:"一月集中讨论"}],
      perMember:[{member:"成员1",line:"冲锋队长"},{member:"成员9",line:"查无此人"}],
      highlights:[{n:1,note:"开场第一枪"},{n:99,note:"越界样本"}],
      ending:"新的一年继续当唐人。"}
  }
  const value = await analyze(ctx)
  // 两个月各一次月度小结，之后全年综合、年度奖项、唐达人月度事件提取；
  // 本测试的模型桩不产出事件，终评按设计跳过（证据不足不评选）。
  assert.deepEqual(calls.map(c=>c.key),
    ["annual-month-v1","annual-month-v1","annual-summary-v1","annual-awards-v1",
     "tang-month-v1","tang-month-v1","tang-members-v1"])
  assert.equal(calls[0].data.月份,"2026-01")
  // 模型数据不含真实昵称/ID。
  for (const {data} of calls) assert.ok(!JSON.stringify(data).includes("甲") && !JSON.stringify(data).includes('"a"'))
  // 月度小结检查点逐月保存（唐达人检查点带 tang 字段，不计入）。
  assert.deepEqual(checkpoints.filter(c=>c.months && !c.tang).map(c=>Object.keys(c.months)),
    [["2026-01"],["2026-01","2026-03"]])
  // 全年综合：别名映射回真实成员，越界编号被丢弃。
  assert.equal(value.narrative,"全年总结长文。")
  assert.equal(value.perMember.length,1)
  assert.equal(value.perMember[0].line,"冲锋队长")
  assert.ok(value.perMember[0].user==="a"||value.perMember[0].user==="b")
  assert.equal(value.highlights.length,1)
  assert.ok(ctx.messages.some(m=>m.id===value.highlights[0].id))
  assert.equal(value.ending,"新的一年继续当唐人。")
})

test("年度分析断点续传：已有月度小结不再重发，缺失月份照常生成",async()=>{
  const {analyze} = await annual
  const ctx = fixture()
  ctx.prior = {months:{"2026-01":"一月小结（缓存）"}}
  const keys = []
  ctx.ask = async(key,instruction,data)=>{
    keys.push(data.月份 || key)
    if (key==="annual-month-v1") return {summary:"三月小结。"}
    return {narrative:"综合。",events:[],perMember:[],highlights:[],ending:""}
  }
  const value = await analyze(ctx)
  // 唐达人月度批次也按 data.月份 记录（无事件 → 不进终评）。
  assert.deepEqual(keys,["2026-03","annual-summary-v1","annual-awards-v1","2026-01","2026-03","tang-members-v1"])
  assert.equal(value.months["2026-01"],"一月小结（缓存）")
  assert.equal(value.months["2026-03"],"三月小结。")
})

test("月度小结或年度综合格式错误时明确报错",async()=>{
  const {analyze} = await annual
  const ctx = fixture()
  ctx.ask = async(key)=> key==="annual-month-v1" ? {summary:""} : {narrative:""}
  await assert.rejects(analyze(ctx),/格式错误/)
  ctx.ask = async()=>({})
  await assert.rejects(analyze(ctx),/格式错误/)
})

test("断点续传根据每月独立映射重绑模型编号，月度与年度保存真实引用",async()=>{
 const {analyze}=await annual;
 const ctx=fixture();
 ctx.prior={months:{"2026-01":"成员1开启话题"},monthRefs:{"2026-01":{"成员1":"a"}}};
 const calls=[];
 ctx.ask=async(key,instruction,data)=>{
  calls.push({key,data});
  if(key==="annual-month-v1")return {summary:"成员1总结三月"};
  if(key==="annual-summary-v1")return {narrative:"成员1和成员2完成年度总结",perMember:[{member:"成员1",line:"成员2的搭档"}]};
  return {};
 };
 const result=await analyze(ctx);
 assert.equal(result.monthRefs["2026-01"]["成员1"],"a");
 assert.equal(result.monthRefs["2026-03"]["成员1"],"b");
 assert.equal(result.yearRefs["成员1"],"b");
 const year=calls.find(x=>x.key==="annual-summary-v1").data;
 assert.equal(year.各月小结[0].小结,"成员2开启话题");
 assert.equal(year.各月小结[1].小结,"成员1总结三月");
 assert.ok(!JSON.stringify(year).includes('"a"')&&!JSON.stringify(year).includes('"b"'));
});
