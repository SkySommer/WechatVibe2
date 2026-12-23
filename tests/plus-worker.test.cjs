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

test("增量：重叠分页、同一时间多条消息、跨页推测与讨论、多次缓存序列化",async()=>{
  const {prepare}=await import("../chatui/plus/worker.js")
  const roster=[{id:"a",name:"甲",profile:{style:[1,2,3]}},{id:"b",name:"乙"}]
  const rows=[
    {id:1,time:10,senderId:"a",intent:"询问",emotion:"平静"},
    {id:2,time:11,senderId:"b",senderAvatar:"乙头像"},
    {id:3,time:11,senderId:"a"},
    {id:4,time:15,senderId:"b",text:"@甲\u2005",replyToUser:"a"},
    {id:5,time:16,senderId:"c",senderName:"丙",profile:{style:[4]},replyToUser:"d"},
    {id:6,time:17,senderId:"d",senderName:"丁",text:"@丙\u2005"},
    {id:7,time:620000,senderId:"d"},
    {id:8,time:630000,senderId:"c"}
  ]
  let result=prepare([],roster)
  for(let i=0;i<rows.length;i++){
    const prev=JSON.parse(JSON.stringify(result))
    const page=rows.slice(Math.max(0,i-1),i+1)
    page.push({...rows[i],id:String(rows[i].id)})
    result=prepare(page,roster,prev)
    assert.deepEqual(result,prepare(rows.slice(0,i+1),roster))
    if (i) assert.equal(result.messages[0],prev.messages[0])
  }
  assert.equal(result.messages[0].intent,"询问")
  assert.equal(result.messages[0].emotion,"平静")
  assert.deepEqual(result.members[0].profile,roster[0].profile)
  assert.deepEqual(result.members[2].profile,rows[4].profile)
  assert.equal(result.network.pairs[0].inferred,1)
  assert.equal(prepare(rows,roster,result).network,result.network)
})

test("增量：同名歧义变动与迟到消息触发校正",async()=>{
  const {prepare}=await import("../chatui/plus/worker.js")
  const roster=[{id:"a",name:"甲"},{id:"b",name:"乙"}]
  const row={id:1,time:10,senderId:"a",text:"@乙\u2005"}
  const added={id:2,time:15,senderId:"c",senderName:"乙"}
  const late={id:3,time:1,senderId:"b",replyToUser:"a"}
  const initial=prepare([row],roster)
  const duplicate=prepare([added],roster,initial)
  assert.equal(initial.network.pairs.length,1)
  assert.equal(duplicate.network.pairs.length,0)
  assert.deepEqual(duplicate,prepare([row,added],roster))
  assert.deepEqual(prepare([late],roster,duplicate),prepare([late,row,added],roster))
})
