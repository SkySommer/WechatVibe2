const test = require("node:test")
const assert = require("node:assert/strict")
const continuity = import("../chatui/plus/continuity.js")
const worker = import("../chatui/plus/worker.js")

const row = (id, fields={}) => ({
  id, time:id*1000, senderId:id%2 ? "甲" : "乙", text:"合成发言"+id,
  historyCursor:"位置"+id, ...fields
})

// Page order and worker delivery match index.js and worker.js. Every simulated
// read receives its own row objects, including when cache boundaries overlap.
async function read(pages, previous=null, overrides={}, signal=new AbortController().signal) {
  const {readDelta} = await continuity
  const {prepare} = await worker
  const cursors = [], progress = [], sent = []
  const host = {
    async page(cursor, received) {
      assert.equal(received,signal)
      cursors.push(cursor)
      assert.ok(cursors.length<=pages.length, "读取了不必要的历史页")
      return structuredClone(pages[cursors.length-1])
    },
    ...overrides
  }
  const target = {postMessage:({page})=>sent.push(structuredClone(page))}
  const delta = await readDelta(host,[1000,6000],previous,target,p=>progress.push(p),signal)
  return {...delta,cursors,progress,sent,stats:prepare(sent.slice().reverse().flat(),[],delta.previous)}
}

test("首次读取含起止边界，跨页按时间合并并复用本机情绪和意图",async()=>{
  const result = await read([
    {messages:[row(5),row(6),row(7)],hasMoreBefore:true,nextCursor:"上一页",
      results:{"5":{emotion:[{label:"平静"}],intent:"提问"},"6":{intentBroad:[{label:"交流"}]}}},
    {messages:[row(-1),row(1),row(2)],hasMoreBefore:true,nextCursor:"早于范围"}
  ])
  assert.deepEqual(result.cursors,[undefined,"上一页"])
  assert.equal(result.count,4)
  assert.equal(result.previous,null)
  assert.equal(result.progress.length,2)
  assert.deepEqual(result.stats.messages.map(m=>m.id),["1","2","5","6"])
  assert.equal(result.stats.messages[2].emotion,"平静")
  assert.equal(result.stats.messages[2].intent,"提问")
  assert.equal(result.stats.messages[3].intent,"交流")
})

test("跨页追加只查询新消息标签，同一时间的新消息不丢失，接话与全量重算一致",async()=>{
  const {prepare} = await worker
  const previous = JSON.parse(JSON.stringify(prepare([row(1),row(2)],[])))
  const sameTime = row(3,{time:2000})
  const labels = []
  const result = await read([
    {messages:[row(4),row(5)],hasMoreBefore:true,nextCursor:"边界"},
    {messages:[row(1),row(2),sameTime],hasMoreBefore:true,nextCursor:"无需读取"}
  ],previous,{
    model:"合成测试",
    async cache(request) {
      assert.equal(request.action,"labels")
      labels.push(request.ids)
      return {labels:{"3":{emotion:"快乐",intent:[{label:"认同"}]}}}
    }
  })
  assert.equal(result.previous,previous)
  assert.deepEqual(labels,[["4","5"],["3"]])
  assert.equal(result.count,3)
  const full = prepare([row(1),row(2),{...sameTime,emotion:"快乐",intent:"认同"},row(4),row(5)],[])
  assert.deepEqual(result.stats,full)
  assert.equal(result.stats.network.pairs[0].inferred,3)
})

test("无新记录时复用统计，停止翻页且不查询标签",async()=>{
  const {prepare} = await worker
  const previous = prepare([row(1),row(2)],[])
  const result = await read([{messages:[row(2)],hasMoreBefore:true}],previous,{
    model:"合成测试",cache:()=>assert.fail("无新增消息不需要标签")
  })
  assert.equal(result.count,0)
  assert.equal(result.stats.network,previous.network)
  assert.deepEqual(result.sent,[])
})

test("重叠区编辑、撤回、引用或发言人改变时放弃旧统计，重新读取范围",async()=>{
  const {prepare} = await worker
  const previous = prepare([row(1),row(2),row(3)],[])
  for (const changed of [
    [row(2,{text:"更正"}),row(3)],
    [row(2,{replyToUser:"甲"}),row(3)],
    [row(2,{time:2200}),row(3)],
    [row(2,{senderId:"丙"}),row(3)],
    [row(2)]
  ]) {
    const result = await read([
      {messages:[row(5)],hasMoreBefore:true,nextCursor:"重叠"},
      {messages:[...changed,row(4)],hasMoreBefore:true,nextCursor:"更早"},
      {messages:[row(1)]}
    ],previous)
    assert.equal(result.previous,null)
    assert.deepEqual(result.stats,prepare([row(1),...changed,row(4),row(5)],[]))
  }
})

test("翻页游标停滞或已取消时中止读取",async()=>{
  const stalled = {messages:[],hasMoreBefore:true,nextCursor:"重复"}
  await assert.rejects(read([stalled,stalled]),/历史游标未前进/)
  await assert.rejects(read([],null,{},AbortSignal.abort()),{name:"AbortError"})
})

test("结果缓存经 JSON 往返后仅恢复同一历史，追加时只允许显式复用前缀",async()=>{
  const {checkpoint,restore} = await continuity
  const snapshot = {lineage:"记录一",messages:[row(1),row(2)]}
  const value = {labels:["日常","其他"]}
  const record = JSON.parse(JSON.stringify(checkpoint(snapshot,value)))
  assert.deepEqual(restore(snapshot,record),value)
  assert.equal(restore(snapshot,undefined),undefined)
  const extended = {...snapshot,messages:[...snapshot.messages,row(3)]}
  assert.equal(restore(extended,record),undefined)
  assert.deepEqual(restore(extended,record,true),value)
  for (const mismatch of [
    {...extended,lineage:"记录二"},
    {...extended,messages:[row(1)]},
    {...extended,messages:[row(1),row(9),row(3)]}
  ]) assert.equal(restore(mismatch,record,true),undefined)
})

test("滚动日期仅保留核对过的相同消息及完整事件",async()=>{
  const {overlapTopics,restore} = await continuity
  const rows = [row(1),row(2)]
  const candidate = {rows,topics:{labels:{1:"甲",2:"乙"},events:[{ids:[0,1]},{ids:[1,2]}]}}
  const snapshot = {lineage:"day2",messages:[...rows,row(3)]}
  const saved = overlapTopics(snapshot,candidate)
  assert.equal(restore(snapshot,saved),undefined)
  assert.deepEqual(restore(snapshot,saved,true).events,[{ids:[1,2]}])
  snapshot.messages[0]={...row(1),text:"已修改"}
  assert.equal(overlapTopics(snapshot,candidate),undefined)
})
