const {test} = require("node:test")
const assert = require("node:assert/strict")
const roles = import("../chatui/plus/roles.js")
const fun = import("../chatui/plus/fun.js")

function fixture() {
  const members = [{id:"a",name:"甲",profile:{summary:"爱运动"}},{id:"b",name:"乙"}]
  const messages = ["一起跑步","一起跑步","一起跑步","https://example.com","表情","要不要再跑一圈？","出发吧"]
    .map((text,i)=>({id:String(i),user:i<6?"a":"b",time:new Date(2026,2,1,0,i).getTime(),
      text,type:i===4?"表情":"文本",emotion:"开心"}))
  const network = {nodes:[{id:"a",partners:["b"],incoming:2,starts:1,reach:1}],pairs:[]}
  return {messages,members,network,ai:{},progress(){},style:"幽默锐评版"}
}

test("角色数据按成员分组，复用原画像并在话题更新后刷新",async()=>{
  const ctx = fixture()
  const {stats} = await roles
  const [a,b] = await stats(ctx)
  assert.equal(a.info.发言,6)
  assert.equal(a.info.占比,"85.7%")
  assert.equal(a.info.活跃天数,1)
  assert.equal(a.info.问号消息,1)
  assert.equal(a.info.画像,"爱运动")
  assert.equal(a.info.表情包,1)
  assert.equal(a.info.链接,1)
  assert.deepEqual(a.info.互动对象,["乙"])
  assert.deepEqual(a.info.情绪,[["开心",6]])
  assert.equal(a.times,3)
  assert.equal(a.streak,6)
  assert.equal(b.info.两分钟内平均接话秒数,60)
  ctx.ai.topics={labels:{0:"运动",1:"运动"}}
  assert.deepEqual((await stats(ctx))[0].info.话题,[["运动",2]])
})

test("角色卡片不接受捏造原话或越界索引，样本不足时不发送",async()=>{
  const ctx=fixture()
  const {analyze}=await roles
  ctx.ask=async(key,instruction,batch)=>{
    assert.equal(batch.length,1)
    return {cards:[{index:0,title:"晨跑达人",tags:["坚持","活力","运动"],position:"带大家跑步",
      review:"带头冲刺",style:"简短",role:"组织",quote:"捏造的发言"}]}
  }
  const {cards}=await analyze(ctx)
  assert.equal(cards.length,1)
  assert.equal(ctx.messages.find(m=>m.id===cards[0].quote).user,"a")
  ctx.ask=async()=>({cards:[]})
  await assert.rejects(analyze(ctx),/格式/)
})

test("颁奖依据保留原消息，忽略非法经典语录索引，短评复用",async()=>{
  const ctx=fixture()
  const {analyze,awards}=await fun
  const list=awards(await (await roles).stats(ctx),ctx)
  assert.equal(list.find(a=>a.title==="群聊复读机").line.text,"一起跑步")
  assert.ok(list.every(a=>ctx.messages.includes(a.line)))
  ctx.ai.roles={cards:[{id:"a",review:"一起出发"}]}
  ctx.ask=async(key,instruction,data)=>{
    assert.equal(key,"fun")
    return {article:"晨跑群",speeches:data.奖项.map(()=>"跑起来"),
      classics:[{index:0,label:"口头禅"},{index:200,label:"金句"},{index:1,label:"虚构"}]}
  }
  const result=await analyze(ctx)
  assert.deepEqual(result.classics,[{id:"0",label:"口头禅"}])
  assert.equal(result.comments[0].text,"一起出发")
  ctx.ask=async()=>({article:"测试",speeches:[],classics:[]})
  await assert.rejects(analyze(ctx),/颁奖/)
  assert.deepEqual(awards([],ctx),[])
})

test("互动搭档只引用该组合的网络样本",async()=>{
  const ctx=fixture()
  ctx.network.pairs=[{a:"a",b:"b",mutual:1,count:4,inferred:1,samples:[{id:"6",user:"b"}]}]
  const pair=(await fun).awards(await (await roles).stats(ctx),ctx).at(-1)
  assert.equal(pair.title,"高频互动搭档")
  assert.equal(pair.line,ctx.messages[6])
  assert.equal(pair.winners.length,2)
  assert.match(pair.basis,/推测 1 次/)
})

test("增量角色只发送发生变化的成员",async()=>{
  const {analyze}=await roles
  const ctx=fixture()
  let calls=0
  ctx.ask=async()=>{
    calls++
    return {cards:[{index:0,title:"晨跑达人",tags:["坚持","活力","运动"],position:"带大家跑步",
      review:"带头冲刺",style:"简短",role:"组织",quote:0}]}
  }
  const saved=await analyze(ctx)
  const next=fixture()
  next.ai.roles=saved
  next.messages.push({...next.messages.at(-1),id:"7"})
  assert.deepEqual(await analyze(next),saved)
  assert.equal(calls,1)
  const changed=fixture()
  changed.ask=ctx.ask
  changed.ai.roles=saved
  changed.messages.push({...changed.messages[0],id:"8"})
  await analyze(changed)
  assert.equal(calls,2)
})
