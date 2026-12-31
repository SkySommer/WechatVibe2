const {test} = require("node:test")
const assert = require("node:assert/strict")
const awards = import("../chatui/plus/awards.js")

function fixture() {
  const messages = [["a","今天版本上线，大家冲了"],["b","冲！"],["a","@乙 设备带了吗"],
    ["b","带了"],["a","凌晨三点还在改 bug"],["b","保重"],["a","链接 https://example.com"]]
    .map(([user,text],i)=>({id:String(i),user,time:new Date(2026,0,3,2+i).getTime(),text,
      type:text.startsWith("链接")?"链接":"文本",reply:i===1?"a":undefined,mentions:text.includes("@乙")?["b"]:[]}))
  return {messages,members:[{id:"a",name:"甲"},{id:"b",name:"乙"}],network:{pairs:[
    {a:"a",b:"b",count:7,mutual:true}]},ai:{},progress(){}}
}

test("样本池确定性编号且按时间排序",async()=>{
  const {samplePool} = await awards
  const ctx = fixture()
  const p1 = samplePool(ctx.messages,name=>name)
  const p2 = samplePool(ctx.messages,name=>name)
  assert.deepEqual(p1.map(x=>x.mid),p2.map(x=>x.mid))
  assert.deepEqual(p1.map(x=>x.row.编号),p1.map((_,i)=>i+1))
  const times = p1.map(x=>ctx.messages.find(m=>m.id===x.mid).time)
  assert.deepEqual(times,[...times].sort((a,b)=>a-b))
})

test("奖项校验：编号获奖人、证据样本、范围禁用年度前缀、去重",async()=>{
  const {samplePool,parseAwards} = await awards
  const ctx = fixture()
  const aliases = new Map([["a","成员1"],["b","成员2"]])
  const reverse = new Map([["成员1","a"],["成员2","b"]])
  const pool = samplePool(ctx.messages,name=>aliases.get(name) || name)
  const parsed = parseAwards({awards:[
    {title:"凌晨修仙奖",winners:["成员1"],reason:"凌晨 3 点仍在改 bug",
     citation:"别人数羊，他数异常日志。",evidence:{n:pool.findIndex(x=>x.mid==="4")+1}},
    {title:"年度废话奖",winners:["成员1"],reason:"包含年度前缀",citation:"x",evidence:{n:1}},
    {title:"凌晨修仙奖",winners:["成员2"],reason:"重复标题",citation:"x",evidence:{n:1}},
    {title:"查无此人奖",winners:["成员9"],reason:"编号不存在",citation:"x",evidence:{n:1}},
    {title:"伪造证据奖",winners:["成员2"],reason:"样本越界",citation:"x",evidence:{n:99}},
    {title:"缺颁奖词奖",winners:["成员2"],reason:"citation 缺失",evidence:{n:1}},
    {title:"组合奖",winners:["成员1","成员2","成员1"],reason:"超过两人截断",citation:"x",evidence:{n:1}},
  ]},{reverse,pool,annual:false})
  assert.deepEqual(parsed.map(a=>a.title),["凌晨修仙奖","组合奖"])
  assert.deepEqual(parsed[0].winners,["a"])
  assert.equal(parsed[0].evidence,"4")
  assert.deepEqual(parsed[1].winners,["a","b"])
  // 年度范围：标题必须以「年度」开头。
  const annualParsed = parseAwards({awards:[
    {title:"普通奖",winners:["成员1"],reason:"r",citation:"c",evidence:{n:1}},
    {title:"年度修仙王",winners:["成员1"],reason:"r",citation:"c",evidence:{n:1}},
  ]},{reverse,pool,annual:true})
  assert.deepEqual(annualParsed.map(a=>a.title),["年度修仙王"])
})

test("动态奖项生成：范围与年度使用不同键，年度携带月度小结",async()=>{
  const {analyzeAwards} = await awards
  const ctx = fixture()
  const calls = []
  ctx.ask = async(key,instruction,data)=>{
    calls.push({key,instruction,data})
    return {awards:[{title:"凌晨修仙奖",winners:["成员1"],reason:"凌晨发言突出",
      citation:"颁奖词。",evidence:{n:1}}]}
  }
  const range = await analyzeAwards({...ctx,annual:false})
  assert.equal(calls[0].key,"awards-v1")
  assert.ok(!calls[0].instruction.includes("年度") || !calls[0].instruction.includes("以「年度」开头"))
  assert.ok(range.awards.length===1 && range.awards[0].evidence==="0")
  assert.equal(range.memberRefs["成员1"],range.awards[0].winners[0])
  // 模型数据不得包含真实昵称。
  assert.ok(!JSON.stringify(calls[0].data).includes("甲"))
  calls.length = 0
  ctx.ask = async(key,instruction,data)=>{
    calls.push({key,instruction,data})
    return {awards:[{title:"年度修仙奖",winners:["成员1"],reason:"全年凌晨发言突出",
      citation:"颁奖词。",evidence:{n:1}}]}
  }
  const year = await analyzeAwards({...ctx,annual:true,months:{"2026-01":"一月小结"}})
  assert.equal(calls[0].key,"annual-awards-v1")
  assert.deepEqual(calls[0].data.各月小结,{"2026-01":"一月小结"})
  assert.ok(calls[0].data.互动组合.length===1)
  assert.equal(year.awards[0].title,"年度修仙奖")
})

test("模型未给出有效奖项时如实留空，不强行造奖",async()=>{
  const {analyzeAwards} = await awards
  const ctx = fixture()
  ctx.ask = async()=>({awards:[]})
  const value = await analyzeAwards({...ctx,annual:false})
  assert.deepEqual(value.awards,[])
  assert.match(value.note,/未产生有充分依据/)
  ctx.ask = async()=>({awards:[{title:"x",winners:["不存在"],reason:"r",citation:"c",evidence:{n:1}}]})
  const empty = await analyzeAwards({...ctx,annual:false})
  assert.equal(empty.awards.length,0)
})
