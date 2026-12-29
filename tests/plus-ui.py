"""Run with Python Playwright and Chromium. Never connects to a running client."""
import sys
from datetime import date
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=root/"chatui"))
Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/chromium" if sys.platform == "linux" else None)
    page = browser.new_page(locale="zh-CN",viewport={"width":1280,"height":940})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror",lambda e: (errors.append(e),print(e)))
    page.route("**/preview",lambda route: route.fulfill(content_type="text/html",body=
        '<meta charset=utf-8><link rel=stylesheet href="/style.css"><link rel=stylesheet href="/plus/base.css"><body class=theme-light>'))
    page.goto("http://127.0.0.1:%s/preview" % server.server_port)
    page.evaluate("""async () => {
      const {openPlus}=await import('/plus/index.js');
      const roster=['小满','阿柚','小鹿','林舟','许夏','老秦','梨子','橙子'].map((name,i)=>({id:String(i),name}));
      const lines=['周六走山脊线，日出之前到。','山顶咖啡，谁带手冲壶？','带上相机，我来拍星空。','我带两只保温杯。','下山一起吃火锅吧！','我订靠窗那一桌。','这周游戏开黑吗？','今晚八点集合！'];
      const topics=['山野徒步','咖啡与美食','摄影器材','周末组队'];
      const labels={},messages=[],events=[];
      const now=new Date();now.setHours(8,0,0,0);
      for(let i=0;i<12;i++){
        const ids=[];
        const team=[[0,1,2],[3,4,5],[1,3,5],[5,6,7]][i%4];
        for(let j=0;j<8+i%5;j++){
          const a=team[j%3],b=team[(j+2)%3],id=String(messages.length);
          ids.push(id);labels[id]=topics[i%4];
          messages.push({id,senderId:String(a),replyToUser:j?String(b):null,historyCursor:id,
            time:+now-(12-i)*86400000+j*16000,text:lines[a],type:'文本'});
        }
        events.push({title:['日出徒步路线敲定','山下火锅订座','星空拍摄准备','周五游戏开黑'][i%4],summary:'大家商量周末的集合地点与时间。',ids,quote:ids[1]});
      }
      const cards=roster.map(({id,name},i)=>({id,title:['追光领队','山顶咖啡师','星空收藏家','移动补给站','火锅外交官','靠窗席掌柜','开黑召集人','八点报时员'][i],
        tags:[["果断","爱户外","有计划"],["细心","爱分享","咖啡控"],["好奇","细腻","浪漫"],["靠谱","周到","爱准备"],["爽快","热情","爱美食"],["主动","务实","细致"],["爱玩","积极","直率"],["守时","干脆","积极"]][i],
        position:["领大家走进清晨的山里。","为山顶预留一杯热咖啡。","让每颗星星都进合照。","把队友的热水也装进背包。","用一顿火锅给徒步收尾。","负责把聚餐的想法落到座位上。","召集大家在游戏里碰面。","负责把今晚变成八点。"][i],
        review:["太阳还没起床，路线已经定了。","海拔可以变，手冲不能少。","背包里装的是整片夜空。","一个人出发，带两个人的水。","下山的动力来自锅底。","菜单还没看，风景先订好了。","在线就是集合信号。","群聊里最短的倒计时。"][i],role:"组织活动",style:"简洁直接"}));
      window.calls=[];
      openPlus({name:'周末出逃计划 · 合成演示',roster,valid:()=>true,page:async()=>({messages}),locate:(cursor,id)=>window.hit=id,
        model:'测试模型',ask:async ({key,data,approved})=>{
          if(!approved) throw Error();
          calls.push(key);
          if(key==='network') return {summary:'阿柚和老秦串起了不同的讨论。'};
          if(key==='roles') return {cards:data.map((p,index)=>({...cards[roster.findIndex(m=>m.name===p.昵称)],index,quote:0}))};
          if(key==='topics-v1'){
            const chunk=data.消息.map(x=>messages.find(m=>new Date(m.time).toLocaleString("zh-CN")===x.时间).id);
            const indices=ids=>ids.map(i=>chunk.indexOf(i)+1).filter(Boolean);
            return {topics:topics.map(name=>({name,ids:indices(chunk.filter(id=>labels[id]===name))})),
              events:events.map(e=>({...e,ids:indices(e.ids),quote:chunk.indexOf(e.quote)+1}))};
          }
          if(key==='fun') return {speeches:data.奖项.map(([title])=>({
            群聊话痨:'话筒交到手里，周末就有了安排。',群聊复读机:'这句话有自己的循环播放键。',话题发动机:'一句出发，群里的背包都收好了。',
            最受关注成员:'群里最忙的路口，条条回复都经过这里。',高频互动搭档:'一人订座，一人备水，补给线闭环。'
          })[title]||'给周末多添了一点热闹。'),comments:[],classics:[{label:'金句',index:0}],article:'从山顶到火锅，大家都在等周末。'};
          if(key==='awards-v1') return {awards:[
            {title:'日出先遣官',winners:['成员1'],reason:'多次在日出前发出集合坐标',
             citation:'太阳还没起床，集合坐标已经躺在群里了。',evidence:{n:1}},
            {title:'补给线双打组合',winners:['成员1','成员2'],reason:'互动组合以供水与备水闭环',
             citation:'一人带壶一人带杯，补给线从山脚一路闭环到山顶。',evidence:{n:2}}]};
          if(key==='annual-month-v1') return {summary:'本月大家主要在商量周末集合地点与路线，氛围轻松。'};
          if(key==='annual-summary-v1') return {narrative:'这一年，周末出逃计划群从日出徒步聊到火锅订座，集合时间越定越早，补给线越带越全。',
            events:[{title:'日出徒步路线敲定',summary:'集合时间与路线的集中讨论'}],
            perMember:[{member:'成员1',line:'领队气质拉满'},{member:'成员2',line:'咖啡因驱动的移动补给站'}],
            highlights:[{n:1,note:'开群第一句'},{n:2,note:'咖啡宣言'}],
            ending:'新的一年，山还是那座山，人还是那群人。'};
          if(key==='annual-awards-v1') return {awards:[{title:'年度日出先遣官',winners:['成员1'],
            reason:'多次在日出前发起集合',citation:'太阳还没起床，他已经把坐标发进群里。',evidence:{n:1}}]};
          if(key==='tang-month-v1') return {events:[{title:'日出前集合令',origin:'成员1',
            supporters:['成员2'],target:null,ids:[1,2,3],quote:1}]};
          if(key==='tang-members-v1') return {members:data.成员.map(m=>({member:m.编号,
            radar:{抽象程度:72,原创能力:64,传染能力:66,单位消息唐度:55,正经反差:61,精神内核:70},evidence:[1]}))};
          if(key==='tang-final-v1') return {winner:'成员1',title:'日出指挥官',reason:'低频但每条都决定全群行程',
            citation:'他一年只说了几句话，但每一句都改变了八个人的起床时间。用最正经的语气干最抽象的事，日出之前他是群里的太阳。这种把朋友从被窝里钓出来的执着，正是唐的精神内核。',
            radar:{'抽象程度':82,'原创能力':78,'传染能力':85,'单位消息唐度':90,'正经反差':88,'精神内核':80},
            scenes:[{n:1,note:'日出集合令'},{n:2,note:'咖啡宣言'},{n:3,note:'保温杯宣言'}],
            quote:{n:1,note:'年度语录'},behaviors:['用正经语气干抽象的事','自带补给线'],
            differences:'别人靠数量，他靠精度。',
            nominees:[{member:'成员2',note:'咖啡因永动机'},{member:'成员3',note:'摄影器材库'}]};
          throw Error(key);
        }});
    }""")
    page.click("[data-load]")
    page.wait_for_selector(".net-dot")
    assert page.evaluate("calls.length")==0
    page.once("dialog",lambda d:d.dismiss())
    page.click(".wp-ai")
    assert page.evaluate("calls.length")==0
    page.on("dialog",lambda d:d.accept())
    for key,selector in zip(["network","roles","topics","fun"],[".net-dot",".pc-card",".pt-ring",".pc-card"]):
        page.click(f'[data-tab={key}]')
        page.click(".wp-ai")
        page.wait_for_selector(selector)
        page.wait_for_selector(".wp-ai:enabled")
        assert "失败" not in page.inner_text('[role=status]')
        assert page.inner_text(".wp-ai") == "本页 AI 分析"
        page.wait_for_timeout(850)
        assert page.eval_on_selector(".wp-body","e=>e.scrollWidth<=e.clientWidth+1")
        page.screenshot(path=root/f"docs/assets/plus/{key}.png")
        page.set_viewport_size({"width":720,"height":820})
        page.evaluate("document.body.classList.remove('theme-light')")
        assert page.eval_on_selector(".wp-body","e=>e.scrollWidth<=e.clientWidth+1")
        if key=="roles":
            page.screenshot(path=root/"docs/assets/plus/dark.png")
        page.evaluate("document.body.classList.add('theme-light')")
        page.set_viewport_size({"width":1280,"height":940})
        if key=="network":
            page.locator(".net-dot").first.dispatch_event("click")
            page.locator(".net-edge").first.dispatch_event("click")
        if key=="roles":
            page.locator("summary").first.click()
            assert page.locator("details[open]").count()==1
        if key=="topics":
            page.locator(".pt-row").first.click()
            page.locator(".pt-controls select").select_option(index=1)
        if key=="fun":
            # 动态奖项：AI 奖项卡片渲染，证据发言就位（点击会关闭对话框，因此只验证存在）。
            assert page.locator(".aw-card").count() == 2
            assert page.locator(".aw-card h3").first.inner_text() != ""
            assert page.locator(".aw-card .pc-quote").count() == 2
            page.locator(".wp-tools select").select_option(index=1)
            page.wait_for_selector(".pc-card")
    # 年度总结 AI 流程：月度小结→全年综合→年度奖项→唐达人金色卡片（六维雷达/名场面）。
    page.click('[data-tab=annual]')
    page.click(".wp-ai")
    page.wait_for_selector(".tang-card")
    assert "年度唐达人" in page.inner_text(".tang-title")
    assert page.locator(".tang-radar").count() == 1
    assert page.locator(".tang-scenes .pc-quote").count() == 3
    assert page.locator(".aw-card").count() >= 1
    assert "娱乐性分析" in page.inner_text(".tang-card")
    page.wait_for_timeout(850)
    assert page.eval_on_selector(".wp-body","e=>e.scrollWidth<=e.clientWidth+1")
    page.screenshot(path=root/f"docs/assets/plus/annual.png")
    # PDF 导出入口：纯浏览器环境无桌面宿主，明示不可用而不是静默失败。
    page.click(".wp-export")
    page.get_by_text("PDF 导出仅在桌面客户端可用",exact=False).wait_for()
    # 收尾：回到趣味页做定位点击（会关闭对话框）。
    page.click('[data-tab=fun]')
    page.locator(".pc-card button").first.click()
    assert page.evaluate("typeof window.hit==='string'")
    page.wait_for_selector(".wv-plus",state="detached")
    # Test the production member toolbar against synthetic history and model responses.
    js = (root/"chatui/app.js").read_text(encoding="utf-8")
    page.add_script_tag(content=js[js.index("const byId ="):js.index("const text =")] +
        js[js.index("function renderMembers("):js.index("function renderProfile(")] +
        js[js.index("function historyResponseValid("):js.index("function historyUrl(")] + """
        const chatState={currentAccount:"test",currentUser:"g@chatroom",view:"persona",sessions:new Map()};
        const portraitState={groupMembers:[]};
        const settingsState={modelSourceSnapshot:{mode:"api",sourceId:"test",api:{model:"测试"}}};
        const cachedProfileFor=()=>null;
        let attempt=0, running=false, reads=0;
        const conversationAnalysisRequested=()=>running;
        const requestConversationAnalysis=()=>{running=!running;return true};
        const now=Date.now(), windows=new Map();
        window.aliasBodies=[];
        window.backgroundBodies=[]; window.__bg=null;
        const api=async(path,opts,signal)=>{
          if(path.startsWith('/api/history?')) { reads++; return {account:"test",user:"g@chatroom",
            messages:[{id:"10",senderId:"a",replyToUser:"b",time:now,text:"出发",historyCursor:"x"}]}; }
          if(path.startsWith('/api/history-range')) return {account:"test",user:"g@chatroom",
            min:now-400*86400000,max:now};
          if(path==="/api/member-alias"){ window.aliasBodies.push(JSON.parse(opts.body)); throw Error("stub拒绝"); }
          if(path==="/api/group-background"){
            const a=JSON.parse(opts.body);
            window.backgroundBodies.push(a);
            if(a.action==="get") return {background:window.__bg};
            window.__bg={content:a.content,digest:"stub",summary:null};
            return {background:window.__bg,summaryError:"未选择 API 模型，摘要未生成"};
          }
          const args=JSON.parse(opts.body);
          if(path==="/api/group-plus/cache"){
            const k=JSON.stringify(args.bounds);
            if(!windows.has(k)) windows.set(k,{ai:{}});
            const saved=windows.get(k);
            if(args.action==="open") return structuredClone(saved);
            if(args.action==="labels") return {labels:{}};
            if(["stats","pending"].includes(args.feature)) saved[args.feature]=args.value;
            else saved.ai[args.feature]=args.value;
            return {ok:true};
          }
          if(!args.approved || args.user!=="g@chatroom") throw Error();
          if(++attempt===1) return new Promise((res,rej)=>signal.onabort=()=>rej(signal.reason));
          if(attempt===2) return {};
          return {summary:args.force?"已重试":"错误"};
        };
        document.body.insertAdjacentHTML("beforeend",'<div id="groupMemberTabs"></div>');
        renderMembers({isGroup:true,members:[{id:"a",name:"小明"},{id:"b",name:"小王"}]});
        """)
    page.get_by_text("群聊分析",exact=True).click()
    page.get_by_text("等待分析",exact=False).wait_for()
    assert page.evaluate("!running && reads===0")
    page.click("[data-load]")
    page.wait_for_selector(".net-edge")
    page.click(".wp-ai")
    page.click("[data-stop]")
    page.get_by_text("已停止",exact=False).wait_for()
    assert page.evaluate("!running")
    page.click(".wp-ai")
    page.get_by_text("重试 AI 分析").click()
    page.get_by_text("已重试").wait_for()
    page.click("[data-x]")
    page.wait_for_selector(".wv-plus",state="detached")
    page.get_by_text("群聊分析",exact=True).click()
    page.get_by_text("已重试").wait_for()
    page.click(".wp-ai")
    assert page.evaluate("reads===1 && attempt===3")
    page.click("[data-load]")
    page.wait_for_selector(".wp-ai:enabled")
    page.click(".wp-ai")
    assert page.evaluate("reads===2 && attempt===3")
    page.locator('input[type=date]').last.fill("2001-01-01")
    page.locator('input[type=date]').first.fill("2001-01-01")
    page.click("[data-load]")
    page.get_by_text("该时段暂无记录",exact=False).wait_for()
    assert page.locator(".wp-ai").is_disabled()
    # 成员昵称映射回归：操作按钮真实入 DOM、搜索过滤、服务端拒绝不崩、输入不被分析任务禁用。
    page.click(".wp-alias")
    page.wait_for_selector(".wp-alias-row")
    assert "[object" not in page.inner_text(".wp-alias-view")
    assert page.locator(".wp-alias-actions button").count() == 3
    page.fill(".wp-alias-search", "小明")
    assert page.locator(".wp-alias-row").count() == 1
    page.fill(".wp-alias-search", "")
    page.locator(".wp-alias-row").first.locator("input").first.fill("侠姐")
    page.click(".wp-alias-save")
    page.get_by_text("保存失败",exact=False).wait_for()
    # 部分草稿契约：只编辑群@昵称时，请求体不得携带未触及的字段（空值=恢复默认）。
    body = page.evaluate("window.aliasBodies.at(-1)")
    assert body["action"] == "save"
    entry = body["entries"][0]
    assert entry["atName"] == "侠姐"
    assert "chatName" not in entry and "reportName" not in entry
    page.locator(".wp-alias-row").first.locator(".wp-alias-reset").click()
    assert page.locator(".wp-alias-row").first.locator("input").first.input_value() == ""
    page.locator(".wp-alias-view .wp-agent-close").click()
    page.wait_for_selector(".wp-alias-view",state="hidden")
    # 群聊背景：空内容拦截、保存请求体契约、本地模式摘要缺失提示、重开后内容持久。
    page.click(".wp-bg")
    page.wait_for_selector(".wp-bg-text")
    page.fill(".wp-bg-text", "")
    page.click(".wp-bg-save")
    page.get_by_text("背景内容不能为空").wait_for()
    page.fill(".wp-bg-text", "背景内容")
    page.click(".wp-bg-save")
    page.get_by_text("已保存，但摘要未生成",exact=False).wait_for()
    body = page.evaluate("window.backgroundBodies.at(-1)")
    assert body["action"] == "save" and body["content"] == "背景内容"
    assert body["account"] == "test" and body["user"] == "g@chatroom"
    page.locator(".wp-bg-view .wp-agent-close").click()
    page.wait_for_selector(".wp-bg-view",state="hidden")
    page.click(".wp-bg")
    page.wait_for_selector(".wp-bg-text")
    assert page.locator(".wp-bg-text").input_value() == "背景内容"
    page.get_by_text("已保存（4 字），摘要未生成").wait_for()
    page.locator(".wp-bg-view .wp-agent-close").click()
    page.wait_for_selector(".wp-bg-view",state="hidden")
    # 年度总结：第五页签，本地概览先行；年份选择器改写日期范围并重新载入缓存。
    today = date.today().isoformat()
    page.locator('input[type=date]').last.fill(today)
    page.locator('input[type=date]').first.fill(today)
    page.click("[data-load]")
    page.wait_for_selector(".wp-ai:enabled")
    page.get_by_text("年度总结",exact=True).click()
    page.wait_for_selector(".an-board")
    assert page.locator(".an-tile").count() == 6
    assert "1 条" in page.inner_text(".an-tiles")
    page.wait_for_function("document.querySelector('.pt-controls select')?.options.length > 0")
    page.locator(".pt-controls select").select_option("2025")
    page.get_by_text("切换到该年").click()
    assert page.locator('input[type=date]').first.input_value() == "2025-01-01"
    assert page.locator('input[type=date]').last.input_value() == "2025-12-31"
    page.get_by_text("等待分析",exact=False).wait_for()
    page.click("[data-load]")
    page.get_by_text("该时段暂无记录",exact=False).wait_for()
    # Closing the dialog must stop the owned task even after the visible chat moved away.
    page.evaluate("chatState.currentUser='other@chatroom'")
    page.click("[data-x]")
    page.wait_for_selector(".wv-plus",state="detached")
    page.wait_for_function("!running", timeout=3000)
    assert not errors
    browser.close()
server.shutdown()
