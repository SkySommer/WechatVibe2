const {test} = require("node:test")
const assert = require("node:assert/strict")
const worker = import("../chatui/plus/worker.js")
const summaries = import("../chatui/plus/summaries.js")
const rows = Array.from({length:55},(_,i)=>({id:String(i),senderId:"ABC"[i%3],
  senderName:["甲","乙","丙"][i%3],text:"消息 "+i,time:i*1000,historyCursor:String(i)}))

test("成员摘要：增量跳过未变化成员，分批5人，证据映射回消息id",async()=>{
  const {analyze}=await summaries
  const {prepare}=await worker
  const stats={...prepare(rows,[]),ai:{},progress(){}}
  const batches=[]
  const ctx={...stats,async checkpoint(){},async ask(key,instruction,data){
    batches.push(data.length)
    return {summaries:data.map((p,index)=>({index,content:"新 "+p.昵称,evidence:[0]}))}
  }}
  const first=await analyze({...ctx,checkpoint(){}})
  assert.deepEqual(batches,[3])
  assert.equal(first.summaries.length,3)
  const a=first.summaries.find(s=>s.id==="A")
  assert.equal(a.content,"新 甲")
  const b=first.summaries.find(s=>s.id==="B")
  assert.equal(b.content,"新 乙")
  const bIds=new Set(rows.filter(m=>m.senderId==="B").map(m=>m.id))
  assert.ok(b.evidence.length>=1 && b.evidence.every(id=>bIds.has(id)))
  // Unchanged members (same key) are carried over; only B/C regenerate.
  const second=await analyze({...ctx,prior:{summaries:[a]},checkpoint(){}})
  assert.deepEqual(batches,[3,2])
  assert.equal(second.summaries.find(s=>s.id==="A").content,"新 甲")
})

test("成员摘要：少于5条发言被排除，格式错误报错",async()=>{
  const {analyze}=await summaries
  const {prepare}=await worker
  const stats={...prepare([{id:"x",senderId:"A",senderName:"甲",text:"只有一条",time:1}],[]),progress(){}}
  const result=await analyze({...stats,ai:{},async ask(){throw Error("不应发起批次")}})
  assert.deepEqual(result.summaries,[])
  const full={...prepare(rows,[]),ai:{},progress(){}}
  await assert.rejects(analyze({...full,async ask(){return {summaries:[{index:0,content:""}]}}}),/格式不完整/)
})
