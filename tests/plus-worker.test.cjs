const test = require("node:test")
const assert = require("node:assert/strict")

test("历史分页重复去重，真实提及仅匹配唯一昵称，多目标与引用去重",async()=>{
  const {prepare} = await import("../chatui/plus/worker.js")
  const members = ["甲","乙 乙","丙","丙"].map((name,i)=>({id:String(i),name}))
  const row={id:1,senderId:"0",time:1,text:"@乙 乙\u2005 @丙\u2005",replyToUser:"1",historyCursor:"cursor"}
  const result=prepare([row,row],members)
  assert.equal(result.messages.length,1)
  assert.equal(result.messages[0].cursor,"cursor")
  assert.deepEqual(result.messages[0].mentions,["1"])
  assert.equal(result.network.pairs[0].count,1)
  assert.equal(result.network.pairs[0].mentions,1)
  assert.equal(result.network.pairs[0].replies,1)
})
test("十万条合成消息不丢失，中心性归一化",async()=>{
  const {prepare} = await import("../chatui/plus/worker.js")
  const count=100000
  const rows=Array.from({length:count},(_,i)=>({id:i,senderId:String(i%80),
    time:i*1000,text:"周末见",replyToUser:String((i+1)%80)}))
  const {network,messages}=prepare(rows,[])
  assert.equal(messages.length,count)
  assert.equal(network.nodes.length,80)
  assert.equal(network.pairs.reduce((sum,p)=>sum+p.count,0),count)
  assert.ok(Math.abs(network.nodes.reduce((sum,n)=>sum+n.rank,0)-1)<1e-8)
})
