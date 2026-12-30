const {test} = require("node:test")
const assert = require("node:assert/strict")
const resume = import("../chatui/plus/resume.js")
const worker = import("../chatui/plus/worker.js")
const topics = import("../chatui/plus/topics.js")
const roles = import("../chatui/plus/roles.js")
const rows = Array.from({length:55},(_,i)=>({id:String(i),senderId:"ABC"[i%3],text:"聚餐 "+i,
  replyToUser:i%4===0 ? "C":undefined,time:i*1000,historyCursor:String(i)}))
const read = async(host,saved={},cache=async()=>({}),signal=new AbortController().signal) =>
  (await resume).collect(host,saved,[0,100000],cache,()=>{},signal)

test("中断后仅拉取未存页，页顺序和断点不变",async()=>{
  const controller=new AbortController()
  let pending
  await assert.rejects(read({
    page:async before=>{assert.equal(before,undefined);return {messages:rows.slice(10),hasMoreBefore:true,nextCursor:"9"}}
  },{},async body=>{
    pending=structuredClone(body.value)
    controller.abort()
  },controller.signal),/abort/i)
  assert.equal(pending.before,"9")
  assert.equal(pending.first,true)
  const {pages,count}=await read({page:async before=>{
    assert.equal(before,"9")
    return {messages:rows.slice(0,10)}
  }},{pending})
  assert.equal(count,rows.length)
  assert.deepEqual(pages.reverse().flat().map(m=>m.id),rows.map(m=>m.id))
})

test("尾页无新消息时不追溯旧页或重查标签，追加统计与全量相同",async()=>{
  const {prepare}=await worker
  const {attachLabels:attach}=await resume
  const stats={...prepare(rows.slice(0,50),[]),token:"token"}
  const unchanged=await read({model:"模拟",page:async()=>({messages:rows.slice(40,50),hasMoreBefore:true})},
    {stats},()=>assert.fail())
  assert.equal(unchanged.count,0)
  assert.equal(unchanged.previous,stats)
  const {pages,previous}=await read({model:"模拟",page:async()=>({messages:rows.slice(40),hasMoreBefore:true})},
    {stats},async body=>assert.notEqual(body.action,"labels"))
  assert.deepEqual(pages.flat().map(m=>m.id),rows.slice(50).map(m=>m.id))
  const increment=prepare(pages.flat(),[],previous)
  assert.deepEqual(increment.network,prepare(rows,[]).network)
  assert.equal(stats.messages.length,50)
  // Labels are per-model data: generation attaches them for the whole context,
  // never the shared pages.
  await attach(increment,async body=>{
    assert.deepEqual(body.ids,rows.map(m=>m.id))
    return {labels:{"50":{intent:[{label:"邀请"}]}}}
  },()=>{},new AbortController().signal)
  assert.equal(increment.messages[50].intent,"邀请")
  const changed=await read({page:async()=>({messages:[{...rows[49],text:"改动"}]})},{stats})
  assert.equal(changed.previous,null)
})

test("话题批次保留五条前文，重启和后续追加均跳过已分类消息",async()=>{
  const {analyze}=await topics
  const many=rows.concat(Array.from({length:65},(_,i)=>({id:String(55+i),senderId:"ABC"[i%3],
    text:"聚餐 "+(55+i),replyToUser:i%4===0 ? "C":undefined,time:(55+i)*1000,historyCursor:String(55+i)})))
  const messages=(await worker).prepare(many,[]).messages
  let prior
  const batches=[]
  const ctx={progress(){},messages,async ask(key,instruction,data){
    batches.push(data.消息.length)
    const ids=data.消息.map(m=>m.编号)
    return {topics:[{name:"聚餐",ids}],events:[{title:"火锅",summary:"商量",ids}]}
  }}
  await assert.rejects(analyze({...ctx,checkpoint:value=>{prior=structuredClone(value);throw Error("停止")}}),/停止/)
  const continued=await analyze({...ctx,prior})
  const updated=await analyze({...ctx,prior:continued})
  await analyze({...ctx,prior:updated})
  assert.deepEqual(batches,[96,24])
  assert.equal(updated.events.length,1)
  assert.equal(updated.events[0].ids.length,120)
})

test("向后扩展时间窗时复用已分析的尾部标签",async()=>{
  const {analyze}=await topics
  const messages=(await worker).prepare(rows,[]).messages
  const priorLabels={}
  for (let i=40;i<55;i++) priorLabels[String(i)]="聚餐"
  let asked=0
  const ctx={progress(){},messages,async ask(key,instruction,data){
    asked++
    const fresh=data.消息.map(m=>m.编号)
    return {topics:[{name:"夜宵",ids:fresh}],events:[]}
  }}
  const result=await analyze({...ctx,prior:{labels:priorLabels,timeline:[]}})
  assert.equal(asked,1)
  assert.equal(result.labels["0"],"夜宵")
  assert.equal(result.labels["39"],"夜宵")
  for (let i=40;i<55;i++) assert.equal(result.labels[String(i)],"聚餐")
})

test("任意重叠范围复用：洞状历史与尾部并存",async()=>{
  const {analyze}=await topics
  const messages=(await worker).prepare(rows,[]).messages
  const priorLabels={}
  for (let i=5;i<15;i++) priorLabels[String(i)]="早茶"
  for (let i=40;i<50;i++) priorLabels[String(i)]="聚餐"
  const asked=[]
  const ctx={progress(){},messages,async ask(key,instruction,data){
    asked.push(data.消息.length)
    const fresh=data.消息.map(m=>m.编号)
    return {topics:[{name:"夜宵",ids:fresh}],events:[]}
  }}
  const result=await analyze({...ctx,prior:{labels:priorLabels,timeline:[]}})
  assert.deepEqual(asked,[35])
  for (let i=5;i<15;i++) assert.equal(result.labels[String(i)],"早茶")
  for (let i=40;i<50;i++) assert.equal(result.labels[String(i)],"聚餐")
  assert.equal(result.labels["0"],"夜宵")
  assert.equal(result.labels["52"],"夜宵")
})

test("成员卡增量跳过不受影响的成员",async()=>{
  const {analyze}=await roles
  const {prepare}=await worker
  const calls=[]
  const ctx={...prepare(rows,[]),ai:{},progress(){},async ask(key,instruction,data){
    calls.push(data.length)
    return {cards:data.map((_,index)=>({index,title:"成员",tags:["甲","乙","丙"],position:"聊天",
      review:"热心",role:"组织",style:"活跃",quote:0}))}
  }}
  const prior=await analyze(ctx)
  const next=prepare([{id:"新增",senderId:"B",text:"今天见",time:80000}],[],ctx)
  await analyze({...ctx,...next,prior})
  assert.deepEqual(calls,[3,1])
})

test("上级停止后不再调度下一页或标签读取",async()=>{
  let active=true, reads=0
  await assert.rejects(read({model:"模拟",requested:()=>active,page:async()=>{
    reads++
    active=false
    return {messages:rows,hasMoreBefore:true,nextCursor:"old"}
  }},{},()=>assert.fail()),{name:"AbortError"})
  assert.equal(reads,1)
})
