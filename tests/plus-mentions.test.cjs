const {test} = require("node:test")
const assert = require("node:assert/strict")
const mentions = import("../chatui/plus/mentions.js")
const worker = import("../chatui/plus/worker.js")
const AT = "\u2005"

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
