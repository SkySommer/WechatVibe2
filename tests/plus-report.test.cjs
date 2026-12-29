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
  source.roster = [{id:"a",avatar:"https://wx.qlogo.cn/mock/current"}]
  const r = await buildReport(source)
  assert.equal(r.kind,"annual")
  assert.equal(r.fileName,"测试群_2026年度群聊总结.pdf")
  assert.deepEqual(r.topics.map(t=>t.name),["日常","工作"])
  assert.equal(r.topics[0].n,3)
  assert.equal(r.ranking[0].name,"甲")
  assert.equal(r.pairs.length,1)
  assert.equal(r.memberCards[0].title,"修仙队长")
  assert.deepEqual(r.avatarSources,[["https://wx.qlogo.cn/mock/current"]])
  assert.equal(r.memberCards[0].avatarIndex,0)
  assert.equal(r.memberCards[1].avatarIndex,null)
  assert.equal(r.memberCards[1].initial,"&lt;")
  assert.equal(r.awards[0].title,"凌晨修仙奖")
  assert.equal(r.classics[0].who,"甲")
  assert.equal(r.annual.tang.winnerName,"&lt;乙&gt;")
  assert.equal(r.annual.tang.winnerAvatarIndex,null)
  assert.equal(r.annual.tang.winnerInitial,"&lt;")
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

test("HTML 版面：流式分页、矢量图、转义与年度唐达人优先区域",async()=>{
  const {buildReport,reportHtml} = await report
  const source = fixture()
  source.start = "2026-01-01"; source.end = "2026-12-31"; source.groupName = '群名"X"'
  source.hasBackground = true
  source.roster = [{id:"a",avatar:"https://wx.qlogo.cn/mock/current"}]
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
  assert.ok(!html.includes("何不当个唐人"))  // 普通群即使有关联背景也不套用唐人街主题
  assert.ok(html.includes("无新增模型调用"))
  // 雷达图在 PDF 独立 HTML 内自带着色（不依赖对话框 CSS），不再黑块。
  assert.ok(html.includes(".rp-tang-radar .tang-poly {fill:rgb(201 162 39 / .28)"))
  // 头像：有头像的成员卡带圆形 img，无头像回退首字占位；唐达人获奖人同规则。
  assert.ok(html.includes('class="rp-avatar"'))
  assert.ok(html.includes("<!--wv-report-avatar:0-->"))
  assert.ok(!html.includes("https://wx.qlogo.cn/mock/current"))
  assert.ok(html.includes("img-src data:"))
  assert.ok(html.includes('data-initial="&lt;"'))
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


test("专属主题仅绑定已关联背景的唐人街，不泄漏给其他群",async()=>{
  const {buildReport,reportHtml} = await report
  for (const [name,hasBackground,expected] of [["唐人街",true,true],["唐人街",false,false],["测试群",true,false],["某唐人街交流群",true,false]]) {
    const source=fixture();Object.assign(source,{start:"2026-01-01",end:"2026-12-31",groupName:name,hasBackground})
    const r=await buildReport(source),html=reportHtml(r)
    assert.equal(r.theme,expected?"tang":"standard")
    assert.equal(html.includes("唐人街研究院 · 群体行为观察中心"),expected)
    assert.equal(html.includes("何不当个唐人"),expected)
    assert.equal(html.includes('class="rp-mark"'),expected)
    assert.equal(html.includes("累计废话产量"),expected)
    assert.ok(html.includes("消息总量") && html.includes("年度唐达人"))
  }
  const source=fixture();Object.assign(source,{start:"2026-01-01",end:"2026-12-31",groupName:"已改名的群",hasBackground:true,backgroundTitle:"# 唐人街：关于「唐」的定义与理解"})
  assert.equal((await buildReport(source)).theme,"tang")
})

test("打印长内容、长昵称、模型零调用与主题前后数据一致",async()=>{
  const {buildReport,reportHtml}=await report
  const source=fixture();Object.assign(source,{start:"2026-01-01",end:"2026-12-31",groupName:"唐人街",hasBackground:true})
  const long="长正文首部"+"完整内容".repeat(400)+"长正文尾部"
  const longName="长昵称"+"ABCDEFGHIJK".repeat(9)+"结束"
  source.members[0].name=longName
  source.ai.roles.cards[0].position=long
  source.ai.annual.awards.awards[0].citation=long
  source.ask=()=>{throw Error("禁止模型调用")}
  const r=await buildReport(source), html=reportHtml(r)
  assert.ok(html.includes(long) && html.includes(longName))
  assert.ok(html.includes('class="rp-member rp-long"') && html.includes('class="rp-award rp-long"'))
  assert.ok(!html.includes("text-overflow:ellipsis") && !html.includes("overflow:hidden") && !html.includes("line-clamp"))
  assert.ok(html.includes("所选统计范围：2026-01-01 至 2026-12-31"))
  const other=await buildReport({...source,groupName:"普通群"})
  for (const key of ["stats","topics","events","pairs","ranking","classics","awards","annualAwards","statAwards","memberCards","funArticle"]) assert.deepEqual(other[key],r[key],key)
  assert.deepEqual({...other.annual,motto:false},{...r.annual,motto:false})
  assert.equal(reportHtml(r).replace(/生成时间 [^·]+/g,"生成时间"),html.replace(/生成时间 [^·]+/g,"生成时间"))
})


test("年度头号大奖之后、年度众生相之前显示六维最高分，保留并列、转义及旧缓存提示",async()=>{
 const {buildReport,reportHtml}=await report;
 const source=fixture();Object.assign(source,{start:"2026-01-01",end:"2026-12-31",groupName:"唐人街",hasBackground:true});
 const oldHtml=reportHtml(await buildReport(source));
 assert.match(oldHtml,/暂无候选人完整六维评分/);
 source.ai.annual.tang.candidateScores=[
   {user:"b",radar:source.ai.annual.tang.radar},
   {user:"a",radar:{"抽象程度":99,"原创能力":90,"传染能力":100,"单位消息唐度":10,"正经反差":90,"精神内核":0}}];
 const r=await buildReport(source),html=reportHtml(r);
 assert.equal(r.annual.tang.leaders.length,6);
 assert.deepEqual(r.annual.tang.leaders[1],{dim:"原创能力",score:90,winners:["&lt;乙&gt;","甲"]});
 assert.equal((html.match(/class="rp-dimension-card"/g)||[]).length,6);
 assert.match(html,/原创能力 · 并列第一/);
 assert.match(html,/<span class="rp-dimension-winner">&lt;乙&gt;<\/span><span class="rp-dimension-winner">甲<\/span>/);
 assert.ok(html.indexOf('class="rp-dimension-awards')>html.indexOf("年度头号大奖"));
 assert.ok(html.indexOf('class="rp-dimension-awards')<html.indexOf('class="rp-narrative"'));
 delete source.ai.annual;
 assert.ok(!reportHtml(await buildReport(source)).includes('class="rp-dimension-awards'));
});


test("头像使用当前 roster 优先，其次候补和旧缓存，同一成员的冠军/成员卡复用，有效 emoji 首字",async()=>{
  const {buildReport,reportHtml}=await report;
  const source=fixture();
  Object.assign(source,{start:"2026-01-01",end:"2026-12-31",groupName:"测试群"});
  source.members[0].avatar="http://wx.qlogo.cn/mock/old";
  source.members[1].name="👩‍🔬测试昵称";
  source.roster=[{id:"a",name:"旧名",avatar:"https://wx.qlogo.cn/mock/new",avatarCandidates:["https://wx.qlogo.cn/mock/candidate"]},
    {id:"b",avatar:"https://wx.qlogo.cn/mock/winner"}];
  const r=await buildReport(source),html=reportHtml(r);
  assert.deepEqual(r.avatarSources,[["https://wx.qlogo.cn/mock/winner"],["https://wx.qlogo.cn/mock/new","https://wx.qlogo.cn/mock/candidate","http://wx.qlogo.cn/mock/old"]]);
  assert.equal(r.annual.tang.winnerAvatarIndex,r.memberCards[1].avatarIndex);
  assert.equal(r.annual.tang.winnerInitial,"👩‍🔬");
  assert.equal(r.memberCards[1].initial,"👩‍🔬");
  assert.equal((html.match(/<!--wv-report-avatar:0-->/g)||[]).length,2);
  assert.ok(!html.includes("qlogo.cn"));
  assert.equal(source.members[0].avatar,"http://wx.qlogo.cn/mock/old");
});

test("报告按各批真实成员编号还原最新昵称，旧缓存无映射的引用不猜测",async()=>{
 const {buildReport,reportHtml}=await report;
 const source=fixture();Object.assign(source,{start:"2026-01-01",end:"2026-12-31",groupName:"测试群",reportNames:{a:{reportName:"拿宝"},b:{reportName:"<细粗>"}}});
 source.ai.topics.events=[{title:"成员1发起",titleRefs:{"成员1":"b"},summary:"成员1回应 成员1回应",summaryParts:[{text:"成员1回应",refs:{"成员1":"a"}},{text:"成员1回应",refs:{"成员1":"b"}}]}];
 source.ai.annual.narrative="成员1与成员10、成员３；活跃成员10人";
 source.ai.annual.yearRefs={"成员1":"a","成员10":"b"};
 source.ai.annual.months={"2026-03":"成员1的活动"};
 source.ai.annual.monthRefs={"2026-03":{"成员1":"b"}};
 source.ai.annual.perMember=[{user:"a",line:"成员10的搭档"}];
 source.ai.annual.awards={memberRefs:{"成员1":"b"},awards:[{title:"成员1奖",winners:["b"],citation:"成员1表现突出"}]};
 source.ai.fun.awards={memberRefs:{"成员1":"a"},awards:[{title:"成员1奖",winners:["a"],citation:"成员1获奖"}]};
 source.ai.annual.tang={...source.ai.annual.tang,title:"成员1的称号",reason:"成员1表现突出",memberRefs:{"成员1":"b"}};
 const raw=structuredClone(source.ai);
 const r=await buildReport(source),html=reportHtml(r);
 assert.equal(r.annual.narrative,"拿宝与&lt;细粗&gt;、某位成员；活跃成员10人");
 assert.equal(r.annual.months[0].summary,"&lt;细粗&gt;的活动");
 assert.equal(r.annual.perMember[0].line,"&lt;细粗&gt;的搭档");
 assert.equal(r.annual.tang.title,"&lt;细粗&gt;的称号");
 assert.equal(r.annual.tang.reason,"<细粗>表现突出");
 assert.equal(r.annualAwards[0].citation,"&lt;细粗&gt;表现突出");
 assert.equal(r.awards[0].citation,"拿宝获奖");
 assert.deepEqual(r.events,[{title:"&lt;细粗&gt;发起",summary:"拿宝回应 &lt;细粗&gt;回应"}]);
 assert.ok(html.includes("旧版分析中部分匿名编号"));
 assert.ok(!html.includes("成员1与")&&!html.includes("成员10的搭档"));
 assert.deepEqual(source.ai,raw);
 // Rename without rebuilding the model result or touching the cache.
 source.reportNames.a.reportName="新昵称";
 assert.match((await buildReport(source)).annual.narrative,/^新昵称/);
});

test("旧缓存只还原可证明的编号，保留消息原文中的成员字样",async()=>{
 const {buildReport,reportHtml}=await report;
 const source=fixture();Object.assign(source,{start:"2026-01-01",end:"2026-12-31",groupName:"测试群",cacheComplete:{annual:true,fun:true}});
 source.ai.annual.months={"2026-03":"成员1讨论了问题"};
 source.ai.annual.narrative="成员999无法核实";
 const r=await buildReport(source);
 assert.notEqual(r.annual.months[0].summary,"成员1讨论了问题");
 assert.equal(r.annual.narrative,"某位成员无法核实");
 source.messages[4].text="原话：成员123";
 assert.match(reportHtml(await buildReport(source)),/原话：成员123/);
});

test("每位年度成员卡使用本人雷达，复用候选分，未知未评，不影响非年度报告",async()=>{
 const {buildReport,reportHtml}=await report;
 const source=fixture();Object.assign(source,{start:"2026-01-01",end:"2026-12-31",groupName:"唐人街",hasBackground:true});
 const winnerRadar=source.ai.annual.tang.radar,otherRadar={...winnerRadar,抽象程度:32,传染能力:100};
 source.ai.annual.memberRadars={rows:[{user:"a",radar:otherRadar,evidence:["0"]}]};
 let r=await buildReport(source),html=reportHtml(r);
 assert.deepEqual(r.memberCards[0].radar,otherRadar);
 assert.deepEqual(r.memberCards[1].radar,winnerRadar);
 assert.equal((html.match(/class="rp-tang-radar rp-member-radar"/g)||[]).length,2);
 assert.equal((html.match(/class="tang-radar"/g)||[]).length,3);
 assert.ok(html.includes("抽象程度 32")&&html.includes("传染能力 100"));
 source.ai.annual.memberRadars={rows:[{user:"a",insufficient:true}]};
 r=await buildReport(source);html=reportHtml(r);
 assert.ok(html.includes("素材不足，未评分"));
 assert.equal((html.match(/class="rp-tang-radar rp-member-radar"/g)||[]).length,1);
 delete source.ai.annual;
 html=reportHtml(await buildReport(source));
 assert.ok(!html.includes('class="rp-tang-radar rp-member-radar"'));
 assert.ok(!html.includes('class="rp-member-radar-note"'));
});
