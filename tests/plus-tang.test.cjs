const {test} = require("node:test")
const assert = require("node:assert/strict")
const tang = import("../chatui/plus/tang.js")

function fixture() {
  // 三种候选人画像：高发言量正常交流者、低频高质量发起者、被动挨骂者。
  const messages = []
  const add = (user,text,month,hour)=>messages.push({id:String(messages.length),user,
    time:new Date(2026,month,4,hour).getTime(),text,type:"文本",mentions:[]})
  for (let i=0;i<30;i++) add("a",`正常交流第${i}条，今天天气不错`,0,10+i%8)
  add("b","把下载器当播放器装了半个小时，还理直气壮地重启了两次电脑",0,2)
  add("c","哈哈哈哈哈你真是个唐，这句话我已经连笑三天了",0,3)
  add("b","一本正经论证下载器需要显卡驱动才能渲染视频画面，全群沉默两分钟",1,1)
  add("a","正常回复，毫无抽象",1,9)
  return {messages,members:[{id:"a",name:"甲"},{id:"b",name:"乙"},{id:"c",name:"丙"}],
    network:{pairs:[]},ai:{},progress(){}}
}

const FINAL_OK = {winner:"成员1",title:"下载器之神",reason:"低频但每条都是名场面",
  citation:"全年发言不足十条，却两次让群集体宕机：一次把下载器当播放器，一次用显卡驱动论证播放问题。他的抽象不靠数量，靠精度。在把正常生活过成行为艺术这件事上，他比谁都认真——这正是唐的精神内核。",
  radar:{"抽象程度":88,"原创能力":90,"传染能力":76,"单位消息唐度":95,"正经反差":70,"精神内核":82},
  scenes:[{n:1,note:"下载器事件现场"},{n:3,note:"显卡驱动论证"},{n:2,note:"群友集体反应"}],
  quote:{n:1,note:"年度语录"},behaviors:["把工具链当玄学","深夜发病"],differences:"比高频成员少说十倍的话，产出十倍的场面。",
  nominees:[{member:"成员2",note:"口头唐人，行为不唐"},{member:"成员3",note:"发言量大但行为正常"}],
  candidateScores:[
    {member:"成员1",radar:{"抽象程度":88,"原创能力":90,"传染能力":76,"单位消息唐度":95,"正经反差":70,"精神内核":82}},
    {member:"成员3",radar:{"抽象程度":90,"原创能力":90,"传染能力":96,"单位消息唐度":70,"正经反差":99,"精神内核":90}}]}

test("分层评选：逐月事件提取→本地汇总→终评，月度批次走轻量键",async()=>{
  const {analyzeTang,aggregate} = await tang
  const ctx = fixture()
  const calls = []
  const checkpoints = []
  ctx.checkpoint = async v => checkpoints.push(v)
  ctx.ask = async(key,instruction,data)=>{
    calls.push({key,data})
    if (key==="tang-month-v1") return {events:[
      {title:"下载器当播放器",origin:"成员1",supporters:["成员3"],target:null,
       ids:[1,2],quote:1},
      {title:"被骂唐",origin:"成员3",supporters:[],target:"成员2",
       ids:[1,3],quote:3}]}
    return FINAL_OK
  }
  const value = await analyzeTang(ctx)
  assert.deepEqual(calls.map(c=>c.key),["tang-month-v1","tang-month-v1","tang-final-v1"])
  // 聚合：发起只算 origin；纯接梗者也进入候选（主动贡献角色），被动挨打不算。
  const {candidates} = aggregate(ctx.messages,{ "2026-01":[
    {title:"t",origin:"b",supporters:["c"],target:null,ids:["2","3"],quote:"2"}]})
  const b = candidates.find(x=>x.id==="b"), c = candidates.find(x=>x.id==="c")
  assert.equal(b.events,1)
  assert.equal(c.supported,1); assert.ok(!c.events)
  // 高发言量正常成员不是候选人（无事件贡献）。
  assert.ok(!candidates.some(x=>x.id==="a"))
  // 终评数据：候选人携带结构化贡献统计与编号样本。
  const final = calls[2].data
  assert.ok(final.候选人.length===2 && JSON.stringify(final).includes("下载器当播放器"))
  // 获奖者映射回真实成员；scenes 指向真实消息。
  assert.equal(value.winner,"b")
  assert.equal(value.memberRefs["成员1"],"b")
  const {dimensionLeaders} = await tang;
  const leaders = dimensionLeaders(value);
  assert.equal(leaders.length,6);
  assert.deepEqual(leaders[0],{dim:"抽象程度",score:90,winners:["a"]});
  assert.deepEqual(leaders[1],{dim:"原创能力",score:90,winners:["b","a"]});
  assert.deepEqual(leaders[2],{dim:"传染能力",score:96,winners:["a"]});
  assert.equal(value.scenes.length,3)
  assert.ok(value.scenes.every(s=>ctx.messages.some(m=>m.id===s.id)))
  assert.ok(checkpoints.length>=2)
})

test("终评反退化校验：获奖者必须是候选人，雷达六维齐全，场景≥3，提名≥2",async()=>{
  const {analyzeTang} = await tang
  const ctx = fixture()
  const cases = [
    {winner:"成员9",radar:FINAL_OK.radar,scenes:FINAL_OK.scenes,quote:FINAL_OK.quote,
     title:"t",reason:"r",citation:"c",behaviors:[],differences:"d",nominees:FINAL_OK.nominees},
    {winner:"成员1",radar:{"抽象程度":88},scenes:FINAL_OK.scenes,quote:FINAL_OK.quote,
     title:"t",reason:"r",citation:"c",behaviors:[],differences:"d",nominees:FINAL_OK.nominees},
    {winner:"成员1",radar:FINAL_OK.radar,scenes:[{n:1,note:"只有一个"}],quote:FINAL_OK.quote,
     title:"t",reason:"r",citation:"c",behaviors:[],differences:"d",nominees:FINAL_OK.nominees},
    {winner:"成员1",radar:FINAL_OK.radar,scenes:FINAL_OK.scenes,quote:FINAL_OK.quote,
     title:"t",reason:"r",citation:"c",behaviors:[],differences:"d",nominees:[]},
  ]
  for (const [i,bad] of cases.entries()) {
    ctx.ask = async(key)=> key==="tang-month-v1" ? {events:[{title:"下载器当播放器",
      origin:"成员1",supporters:[],target:null,ids:[1,2],quote:1}]} : bad
    const value = await analyzeTang(ctx)
    assert.ok(value.unavailable,`case ${i} 应无法核实`)
    assert.ok(!value.winner,`case ${i} 不得随机指定获奖者`)
  }
})

test("全年无候选事件时如实展示暂未完成评选",async()=>{
  const {analyzeTang} = await tang
  const ctx = fixture()
  const keys = []
  ctx.ask = async(key)=>{ keys.push(key); return {events:[]} }
  const value = await analyzeTang(ctx)
  assert.deepEqual(keys,["tang-month-v1","tang-month-v1"])
  assert.match(value.note,/暂未完成评选/)
  assert.ok(!value.winner)
})

test("终评模型失败降级为可重试错误，不崩溃",async()=>{
  const {analyzeTang} = await tang
  const ctx = fixture()
  ctx.ask = async(key)=> key==="tang-month-v1" ? {events:[{title:"下载器当播放器",
    origin:"成员1",supporters:[],target:null,ids:[1,2],quote:1}]} : (()=>{throw Error("模型超时")})()
  const value = await analyzeTang(ctx)
  assert.match(value.error,/模型超时/)
  assert.ok(!value.winner)
})

test("反退化：高发言量、频用唐字、被攻击最多者都不因数量成为候选人",async()=>{
  const {aggregate} = await tang
  const messages = []
  const add = (user,text,month,hour)=>messages.push({id:String(messages.length),user,
    time:new Date(2026,month,4,hour).getTime(),text,type:"文本",mentions:[]})
  // d 发言最多且句句带「唐」；e 被攻击次数最多；两人都没有主动事件贡献。
  for (let i=0;i<60;i++) add("d",`唐唐唐${i}今天也很唐`,0,9)
  for (let i=0;i<40;i++) add("e",`又挨骂了${i}`,0,10)
  for (let i=0;i<20;i++) add("f",`正常发言${i}`,1,11)
  const monthly = {"2026-01":[
    {title:"抽象事件一",origin:"f",supporters:[],target:"e",ids:["0","1"],quote:"0"},
    {title:"抽象事件二",origin:"f",supporters:[],target:"e",ids:["2","3"],quote:"2"},
    {title:"抽象事件三",origin:"f",supporters:[],target:"e",ids:["4","5"],quote:"4"}],
    "2026-02":[{title:"抽象事件四",origin:"f",supporters:[],target:"d",ids:["6","7"],quote:"6"}]}
  const {candidates} = aggregate(messages,monthly)
  // d/e 只以被攻击或词频出现，不进入候选；唯一发起者 f 入选。
  assert.deepEqual(candidates.map(c=>c.id),["f"])
  assert.equal(candidates[0].events,4)
  assert.ok(candidates.every(c=>!(c.targeted > c.events)))
})


test("旧年度缓存仅补评一次：沿用已有事件，总冠军与其他年度内容不变",async()=>{
  const {refreshTangScores,canRefreshScores} = await import("../chatui/plus/annual.js");
  const {dimensionLeaders} = await tang;
  const ctx=fixture();
  const prior={narrative:"旧年度总结",awards:{awards:[]},tang:{
    winner:"b",title:"旧称号",reason:"旧理由",radar:FINAL_OK.radar,
    months:{"2026-01":[{title:"旧事件",origin:"b",supporters:["c"],target:null,ids:["30","31"],quote:"30"}]}
  }};
  assert.ok(canRefreshScores(prior.tang));
  const original=structuredClone(prior),calls=[];
  ctx.ask=async(key,instruction,data)=>{
    calls.push(key);
    assert.match(instruction,/仅补充/);
    assert.equal(data.已确定冠军,"成员1");
    assert.deepEqual(data.原冠军评分,FINAL_OK.radar);
    return {candidateScores:[FINAL_OK.candidateScores[0],{...FINAL_OK.candidateScores[1],member:"成员2"}]};
  };
  const result=await refreshTangScores({...ctx,prior});
  assert.deepEqual(calls,["tang-final-v1"]);
  assert.equal(dimensionLeaders(result.tang).length,6);
  assert.deepEqual({...result,tang:{...result.tang,candidateScores:undefined}},{...original,tang:{...original.tang,candidateScores:undefined}});
  assert.deepEqual(prior,original);
  assert.ok(!canRefreshScores(result.tang));
  ctx.ask=async()=>({candidateScores:[FINAL_OK.candidateScores[0]]});
  await assert.rejects(refreshTangScores({...ctx,prior}),/评分不完整/);
  assert.deepEqual(prior,original);
});

test("缺失或重复评分、冠军分不一致均不生成虚假最高分",async()=>{
  const {dimensionLeaders}=await tang;
  const winner={user:"b",radar:FINAL_OK.radar};
  const other={user:"c",radar:FINAL_OK.candidateScores[1].radar};
  for(const rows of [undefined,[],[other],[winner,winner],[winner,{...other,radar:{抽象程度:100}}],
    [{...winner,radar:{...winner.radar,抽象程度:10}},other]]) {
    assert.deepEqual(dimensionLeaders({winner:"b",radar:FINAL_OK.radar,candidateScores:rows}),[]);
  }
});
