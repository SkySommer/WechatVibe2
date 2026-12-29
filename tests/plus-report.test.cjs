const {test} = require("node:test")
const assert = require("node:assert/strict")
const report = import("../chatui/plus/report.js")

function fixture() {
  const messages = [["a","今天版本上线，大家冲了"],["b","冲！"],["a","@乙 设备带了吗"],
    ["b","带了"],["a","凌晨三点还在改 bug，救命"],["b","链接 https://example.com/x"]]
    .map(([user,text],i)=>({id:String(i),user,time:new Date(2026,2,4,2+i).getTime(),text,
      type:text.startsWith("链接")?"链接":"文本",reply:i===1?"a":undefined,mentions:text.includes("@乙")?["b"]:[]}))
  return {messages,members:[{id:"a",name:"甲"},{id:"b",name:"<乙>"}],
    network:{nodes:[{id:"a",partners:["b"],incoming:2,starts:1,reach:1},
                    {id:"b",partners:["a"],incoming:1,starts:0,reach:0}],
             pairs:[{a:"a",b:"b",count:7,mutual:true},{a:"a",b:"ghost",count:9,mutual:false}]},
    ai:{topics:{labels:{0:"日常",1:"日常",2:"工作",3:"工作",4:"日常"},
        events:[{title:"版本上线夜",summary:"集中讨论发布节奏"}]},
      roles:{cards:[{id:"a",title:"修仙队长",position:"带大家熬夜",tags:["可靠","夜猫子"]}]},
      fun:{article:"群聊锐评全文。",classics:[{label:"金句",id:"4"}],
        awards:{awards:[{title:"凌晨修仙奖",winners:["a"],citation:"别人数羊，他数日志。"}]}},
      annual:{narrative:"年度众生相长文。",months:{"2026-03":"三月小结"},ending:"明年继续。",
        perMember:[{user:"a",line:"冲锋队长"}],
        awards:{awards:[{title:"年度修仙王",winners:["a"],citation:"低频高质。"}]},
        tang:{winner:"b",title:"下载器之神",reason:"低频高质",winnerName:"",
          radar:{"抽象程度":88,"原创能力":90,"传染能力":76,"单位消息唐度":95,"正经反差":70,"精神内核":82},
          scenes:[{id:"1"},{id:"2"},{id:"3"}],quote:{id:"1"},behaviors:["深夜发病"],
          differences:"靠精度。",citation:"颁奖词全文。",nominees:[{user:"a",note:"话多"}]}}},
    progress(){}}
}

test("报告装配：话题占比、成员排名、组合、奖项与年度检测，全部本地计算",async()=>{
  const {buildReport} = await report
  const source = fixture()
  source.start = "2026-01-01"; source.end = "2026-12-31"; source.groupName = "测试群"
  const r = await buildReport(source)
  assert.equal(r.kind,"annual")
  assert.equal(r.fileName,"测试群_2026年度群聊总结.pdf")
  assert.deepEqual(r.topics.map(t=>t.name),["日常","工作"])
  assert.equal(r.topics[0].n,3)
  assert.equal(r.ranking[0].name,"甲")
  assert.equal(r.pairs.length,1)
  assert.equal(r.memberCards[0].title,"修仙队长")
  assert.equal(r.awards[0].title,"凌晨修仙奖")
  assert.equal(r.classics[0].who,"甲")
  assert.equal(r.annual.tang.winnerName,"&lt;乙&gt;")
  // 组合区只包含真实出现过的成员（未匹配成员被过滤；名称已转义）。
  assert.ok(r.pairs.every(p=>[p.a,p.b].every(n=>["甲","&lt;乙&gt;"].includes(n))))
})

test("范围报告：无年度数据时使用范围文件名，不含唐人街结语",async()=>{
  const {buildReport} = await report
  const source = fixture()
  delete source.ai.annual
  source.start = "2026-03-01"; source.end = "2026-03-31"; source.groupName = "测试群"
  source.hasBackground = true
  const r = await buildReport(source)
  assert.equal(r.kind,"range")
  assert.equal(r.fileName,"测试群_2026-03-01至2026-03-31_群聊分析.pdf")
  const html = (await report).reportHtml(r)
  assert.ok(!html.includes("何不当个唐人"))
})

test("HTML 版面：单页 CSS、矢量图、转义与年度唐达人优先区域",async()=>{
  const {buildReport,reportHtml} = await report
  const source = fixture()
  source.start = "2026-01-01"; source.end = "2026-12-31"; source.groupName = '群名"X"'
  source.hasBackground = true
  const r = await buildReport(source)
  assert.equal(r.fileName,"群名X_2026年度群聊总结.pdf")
  const html = reportHtml(r)
  assert.ok(html.includes('@page {size: A4 landscape'))
  // 流式多页版面：内容分页自然流动（无固定高度/钳制），条目保持原子不跨页截断。
  assert.ok(html.includes("break-inside:avoid"))
  assert.ok(!html.includes("-webkit-line-clamp") && !html.includes("209.5mm"))
  assert.ok(html.includes("月度小结") && html.includes("成员一句话年度总结"))
  // 与全体成员分析重复的「核心成员与人物定位」面板已移除，不再双份呈现。
  assert.ok(!html.includes("核心成员与人物定位"))
  assert.ok(html.includes("全体成员分析"))
  assert.ok(!html.includes("<script"))
  // 危险字符与 HTML 结构一律转义。
  assert.ok(html.includes("群名&quot;X&quot;") && !html.includes('群名"X"'))
  assert.ok(html.includes("&lt;乙&gt;"))
  // 年度区：唐达人金色区域存在且带雷达 SVG；结语仅在关联背景时出现。
  assert.ok(html.includes("年度唐达人") && html.includes("<svg"))
  assert.ok(html.includes("何不当个唐人"))
  assert.ok(html.includes("无新增模型调用"))
  // 雷达图在 PDF 独立 HTML 内自带着色（不依赖对话框 CSS），不再黑块。
  assert.ok(html.includes(".rp-tang-radar .tang-poly {fill:rgb(201 162 39 / .28)"))
  // 全体成员分析：除未知成员外人人有卡，含本地统计与角色/年度/锐评合并字段。
  assert.ok(html.includes("全体成员分析"))
  assert.ok(r.memberCards.length === 2)
  assert.equal(r.memberCards[0].title,"修仙队长")
  assert.equal(r.memberCards[0].line,"冲锋队长")
  assert.ok(html.includes("年度：冲锋队长"))
  // 颁奖全量：统计奖项（本地评定）+ 动态奖项都不截断，统计奖项带 AI 颁奖词与样本。
  assert.ok(html.includes("统计奖项 · 依本地数据评定（全部）"))
  assert.ok(html.includes("动态奖项 · AI 依数据生成（全部）"))
  assert.ok(r.statAwards.length >= 1)
  assert.ok(html.includes("✦ 深夜守护者") || r.statAwards.some(a=>a.title.includes("深夜")))
})

test("唐达人缺席时版面如实标注，文件名在跨年范围退回范围命名",async()=>{
  const {buildReport,reportHtml} = await report
  const source = fixture()
  source.ai.annual.tang = {note:"暂未完成评选"}
  source.ai.annual.awards = {error:"模型超时"}
  source.start = "2025-11-01"; source.end = "2026-02-28"; source.groupName = "跨年群"
  const r = await buildReport(source)
  const html = reportHtml(r)
  assert.ok(html.includes("暂未完成「年度唐达人」评选"))
  assert.ok(html.includes("年度奖项生成失败（模型超时）"))
  assert.equal(r.fileName,"跨年群_2025-11-01至2026-02-28_群聊分析.pdf")
})
