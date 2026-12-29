"""Synthetic browser regression for legacy-score refresh and the PDF export entry.
Run: CHROMIUM_PATH=/path/to/chromium python tests/plus-six-dimension-ui.py
No real records, desktop print dialog, provider, or network beyond loopback.
"""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=root/"chatui"))
Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH", "/usr/bin/chromium"),
                                args=["--no-sandbox", "--disable-dev-shm-usage"])
    page = browser.new_page(locale="zh-CN")
    page.route("**/preview", lambda route: route.fulfill(content_type="text/html", body=
        '<meta charset=utf-8><link rel=stylesheet href="/style.css"><link rel=stylesheet href="/plus/base.css">'))
    page.goto(f"http://127.0.0.1:{server.server_port}/preview")
    page.evaluate("""async () => {
      const {openPlus}=await import('/plus/index.js');
      const {prepare}=await import('/plus/worker.js');
      const roster=[{id:'a',name:'模拟甲'},{id:'b',name:'模拟乙'},{id:'c',name:'模拟丙'}];
      const time=+new Date(2026,0,4,10);
      const raw=Array.from({length:6},(_,i)=>({id:String(i),senderId:roster[i%3].id,
        replyToUser:roster[(i+1)%3].id,historyCursor:String(i),time:time+i*1000,text:'合成素材'+i,type:'文本'}));
      const stats=prepare(raw,roster);
      // Legacy shared stats contain stale/missing avatars; current roster has new URLs.
      stats.members.find(m=>m.id==='a').avatar='http://wx.qlogo.cn/mock/old';
      roster[0].avatar='https://wx.qlogo.cn/mock/current';
      roster[0].avatarCandidates=['https://wx.qlogo.cn/mock/candidate'];
      roster[1].avatar='https://wx.qlogo.cn/mock/current-b';
      stats.token='fixture';stats.end=+new Date(2026,11,31,23,59,59,999);
      const radar={抽象程度:88,原创能力:90,传染能力:76,单位消息唐度:95,正经反差:70,精神内核:82};
      const legacy={narrative:'成员1与成员2完成旧年度正文',yearRefs:{'成员1':'a','成员2':'b'},tang:{winner:'a',title:'旧称号',reason:'旧理由',radar,
        scenes:[],nominees:[],citation:'旧颁奖词',months:{'2026-01':[{title:'合成事件',origin:'a',
          supporters:['b'],target:null,ids:['0','1','2'],quote:'0'}]}}};
      window.saved={stats,lastBounds:[+new Date(2026,0,1),stats.end],
        ai:{annual:{value:legacy,partial:false,size:stats.messages.length,last:stats.messages.at(-1).id,token:stats.token}}};
      window.original=structuredClone(legacy);window.calls=[];window.exports=[];
      window.desktopHost={exportPlusPdf:async payload=>{exports.push(payload);return {saved:true,pages:1,path:'fixture.pdf'};}};
      openPlus({name:'唐人街',roster,aliases:{b:{reportName:'报告乙'}},valid:()=>true,
        model:'合成测试模型',saveAliases:async entries=>Object.fromEntries(entries.map(({id,...fields})=>[id,fields])),cache:async args=>{
          if(args.action==='open')return structuredClone(saved);
          if(args.action==='save'&&args.feature==='annual'){saved.ai.annual=args.value;return {};}
          throw Error('不应读取或改写其他缓存：'+args.action);
        },ask:async req=>{
          calls.push(req.key);
          if(!req.approved)throw Error('未批准');
          if(req.key==='tang-members-v1'){
            if(req.data.成员.length!==1)throw Error('重复评价候选人');
            return {members:[{member:req.data.成员[0].编号,radar:{...radar,抽象程度:66},evidence:[1]}]};
          }
          if(req.key!=='tang-final-v1'||!req.instruction.includes('仅补充'))throw Error('非补评请求');
          return {candidateScores:[{member:req.data.已确定冠军,radar},
            {member:req.data.候选人.find(x=>x.编号!==req.data.已确定冠军).编号,radar:{抽象程度:99,原创能力:90,
            传染能力:100,单位消息唐度:12,正经反差:85,精神内核:90}}]};
        }
      });
    }""")
    page.locator(".wp-ai:enabled").wait_for()
    page.click("[data-tab=annual]")
    page.get_by_text("旧版缓存尚无候选人六维评分", exact=False).wait_for()
    page.click(".wp-export")
    page.wait_for_function("exports.length===1")
    assert page.evaluate("calls.length===0 && exports[0].html.includes('暂无候选人完整六维评分')")
    assert page.evaluate("""exports[0].avatarSources[0].join(',')==='https://wx.qlogo.cn/mock/current,https://wx.qlogo.cn/mock/candidate,http://wx.qlogo.cn/mock/old' &&
      exports[0].avatarSources[1][0]==='https://wx.qlogo.cn/mock/current-b' && exports[0].html.includes('模拟甲与报告乙完成旧年度正文') && !exports[0].html.includes('成员1与成员2完成旧年度正文') &&
      !exports[0].html.includes('qlogo.cn') &&
      (exports[0].html.match(/<!--wv-report-avatar:0-->/g)||[]).length===2""")
    page.locator(".wp-ai:enabled").wait_for()
    page.once("dialog", lambda d: d.dismiss())
    page.click(".wp-ai")
    assert page.evaluate("calls.length===0")
    page.on("dialog", lambda d: d.accept())
    page.click(".wp-ai")
    page.wait_for_function("saved.ai.annual.value.tang.candidateScores?.length===2 && saved.ai.annual.value.memberRadars?.rows?.length===1")
    page.locator(".wp-ai:enabled").wait_for()
    assert page.evaluate("""JSON.stringify(calls)==='["tang-final-v1","tang-members-v1"]' &&
      saved.ai.annual.value.narrative===original.narrative &&
      saved.ai.annual.value.tang.winner===original.tang.winner &&
      saved.ai.annual.value.tang.citation===original.tang.citation""")
    page.click(".wp-export")
    page.wait_for_function("exports.length===2")
    assert page.evaluate("""calls.length===2 &&
      (exports[1].html.match(/class="rp-dimension-card"/g)||[]).length===6 &&
      (exports[1].html.match(/class="rp-tang-radar rp-member-radar"/g)||[]).length===3 &&
      exports[1].html.includes("报告乙") && exports[1].html.includes("并列第一")""")
    page.locator(".wp-ai:enabled").wait_for()
    page.click(".wp-ai")
    assert page.evaluate("calls.length===2")
    page.click(".wp-alias")
    alias_fields=page.locator('.wp-alias-row[data-id="a"] input')
    alias_fields.nth(2).fill("新报告甲")
    page.click(".wp-alias-save")
    page.get_by_text("昵称映射已保存",exact=False).wait_for()
    page.locator(".wp-export").click()
    page.wait_for_function("exports.length===3")
    assert page.evaluate("calls.length===2 && exports[2].html.includes('新报告甲与模拟乙完成旧年度正文')")
    browser.close()
server.shutdown()
print("legacy refresh / cancellation / existing champion / alias / repeated zero-call PDF export: PASS")
