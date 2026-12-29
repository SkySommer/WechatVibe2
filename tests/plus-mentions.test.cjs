const {test} = require("node:test")
const assert = require("node:assert/strict")
const mentions = import("../chatui/plus/mentions.js")
const worker = import("../chatui/plus/worker.js")
const AT = "\u2005"

test("多别名：分隔拆分、去重合并，待确认提及计数与首见时间",async()=>{
  const {splitAlias,joinAlias,pendingMentionCounts,pendingMentionFirstSeen}=await mentions
  assert.deepEqual(splitAlias("暹、小明白,小明； 暹"),["暹","小明白","小明"])
  assert.deepEqual(splitAlias(""),[])
  assert.equal(joinAlias(["暹","小明白","暹"," 小明 "]),"暹、小明白、小明")
  const messages=[
    {time:1000,text:`@小明白${AT}开会`},
    {time:2000,text:`@暹${AT}收到`},
    {time:3000,text:`@小明白${AT}@旧名字${AT}都来`},
  ]
  const unresolved=new Set(["小明白","旧名字"])
  assert.deepEqual([...pendingMentionCounts(messages,unresolved)],[["小明白",2],["旧名字",1]])
  assert.deepEqual([...pendingMentionFirstSeen(messages,unresolved)],[["小明白",1000],["旧名字",3000]])
})

test("提及解析：多人@识别、正文剥离、邮箱与普通@不受影响",async()=>{
  const {mentionNames,stripMentions}=await mentions
  assert.deepEqual(mentionNames(`@张三${AT}@李四${AT}今晚打游戏吗？`),["张三","李四"])
  assert.equal(stripMentions(`@张三${AT}@李四${AT}今晚打游戏吗？`),"今晚打游戏吗？")
  assert.equal(stripMentions("晚上好@张三"+AT+"，吃饭"),"晚上好，吃饭")
  assert.deepEqual(mentionNames("发到 test@example.com 与 @chatroom"),[])
  assert.equal(stripMentions("发到 test@example.com 与 @chatroom"),"发到 test@example.com 与 @chatroom")
  assert.deepEqual(mentionNames(`@张三${AT}在吗@张三${AT}？`),["张三"])
  assert.equal(stripMentions(`@张三${AT}@李四${AT}`),"")
})

test("worker 互动网络：@昵称建边，纯@消息不进词频但保留提及",async()=>{
  const {prepare}=await worker
  const rows=[
    {id:"1",senderId:"A",senderName:"甲",text:`@乙${AT}开会了`,time:1000},
    {id:"2",senderId:"B",senderName:"乙",text:"收到",time:2000},
    {id:"3",senderId:"C",senderName:"丙",text:`@不存在的人${AT}条目`,time:3000},
  ]
  const result=prepare(rows,[],null)
  const m1=result.messages.find(m=>m.id==="1")
  assert.deepEqual(m1.mentions,["B"])
  const m3=result.messages.find(m=>m.id==="3")
  assert.deepEqual(m3.mentions,[])
  assert.ok(result.addressed.some(([name,id])=>name==="乙"&&id==="B"))
  assert.ok(result.addressed.some(([name,id])=>name==="不存在的人"&&id===null))
})

test("无归属行（系统残留/无发送者媒体）不制造未知成员",async()=>{
  const {prepare}=await worker
  const rows=[
    {id:"1",senderId:"A",senderName:"甲",text:"正常发言",time:1000},
    {id:"2",senderId:"",senderName:"",text:"",type:"系统消息",time:2000},
    {id:"3",senderId:"",senderName:"",text:"",type:"视频",time:3000},
    {id:"4",senderId:"B",senderName:"乙",text:"回复",time:4000},
  ]
  const result=prepare(rows,[],null)
  assert.ok(!result.members.some(m=>m.id==="unknown"||m.name==="未知成员"))
  assert.ok(!result.messages.some(m=>m.id==="2"||m.id==="3"))
  assert.equal(result.members.length,2)
})

test("昵称映射：别名解析到同一成员ID，同名冲突不归并，自@排除",async()=>{
  const {prepare}=await worker
  const roster=[
    {id:"A",name:"Artorias",aliasNames:["暹"]},
    {id:"B",name:"小明"},
    {id:"C",name:"乙",aliasNames:["重名"]},
    {id:"D",name:"丙",aliasNames:["重名"]},
  ]
  const rows=[
    {id:"1",senderId:"B",senderName:"小明",text:`@暹${AT}该你了`,time:1000},
    {id:"2",senderId:"A",senderName:"Artorias",text:`@重名${AT}谁啊`,time:2000},
    {id:"3",senderId:"B",senderName:"小明",text:`@Artorias${AT}马上`,time:3000},
    {id:"4",senderId:"A",senderName:"Artorias",text:`@暹${AT}自提一条`,time:4000},
  ]
  const result=prepare(rows,roster,null)
  assert.deepEqual(result.messages.find(m=>m.id==="1").mentions,["A"])
  assert.deepEqual(result.messages.find(m=>m.id==="2").mentions,[])
  assert.deepEqual(result.messages.find(m=>m.id==="3").mentions,["A"])
  assert.deepEqual(result.messages.find(m=>m.id==="4").mentions,[])
  assert.ok(result.addressed.some(([name,id])=>name==="重名"&&id===null))
  assert.ok(result.addressed.some(([name,id])=>name==="暹"&&id==="A"))
})

test("裸@已知别名：无特殊空格也剥离建边，邮箱保留，别名变化触发重建",async()=>{
  const {prepare}=await worker
  const roster=[
    {id:"A",name:"牛哲",aliasNames:["哥们大婚"]},
    {id:"B",name:"拿宝"},
  ]
  const rows=[
    {id:"1",senderId:"B",senderName:"拿宝",text:"@哥们大婚",time:1000},
    {id:"2",senderId:"A",senderName:"牛哲",text:`@哥们大婚${AT}来了`,time:2000},
    {id:"3",senderId:"B",senderName:"拿宝",text:"邮箱 x@came.com 保留",time:3000},
  ]
  const first=prepare(rows,roster,null)
  const m1=first.messages.find(m=>m.id==="1")
  assert.equal(m1.analysisText,"")
  assert.deepEqual(m1.mentions,["A"])
  assert.equal(first.messages.find(m=>m.id==="2").analysisText,"来了")
  assert.equal(first.messages.find(m=>m.id==="3").analysisText,"邮箱 x@came.com 保留")
  assert.ok(first.addressed.some(([name,id])=>name==="哥们大婚"&&id==="A"))
  // 名称/别名未变：增量沿用旧统计。
  const second=prepare([{id:"4",senderId:"B",senderName:"拿宝",text:"新增一条",time:4000}],roster,first)
  assert.equal(second.normRev,first.normRev)
  assert.equal(second.messages.length,4)
  // 别名变化：normRev 失配 → 丢弃旧缓存全量重建。
  const roster2=[{id:"A",name:"牛哲",aliasNames:["宇宙大婚"]},{id:"B",name:"拿宝"}]
  const third=prepare([],roster2,{...first,normRev:"999"})
  assert.equal(third.messages.length,0)
  assert.notEqual(third.normRev,first.normRev)
})
