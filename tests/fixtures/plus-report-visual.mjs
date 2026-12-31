// Synthetic-only print fixture; no app database, real chat or provider access.
// node tests/fixtures/plus-report-visual.mjs <checkout> <output-directory>
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
if (!process.argv[2] || !process.argv[3]) throw Error('Usage: plus-report-visual.mjs <checkout> <output-directory>');
const {buildReport,reportHtml}=await import(pathToFileURL(path.resolve(process.argv[2],'chatui/plus/report.js')));
const folder=process.argv[3];
const avatarJpeg=process.env.AVATAR_FIXTURE_JPEG ? await fs.readFile(process.env.AVATAR_FIXTURE_JPEG) : null;
const avatarModule=avatarJpeg ? createRequire(import.meta.url)(path.resolve(process.argv[2],'scripts/report-avatars.cjs')) : null;
await fs.mkdir(folder,{recursive:true});
const repeat=(str,n)=>Array(n).fill(str).join('');
function fixture({name='虚构测试群',annual=false,n=10,heavy=false,missing=false,empty=false,background=false}={}) {
 const members=Array.from({length:n},(_,i)=>({id:`fiction-${i}`,name:i===3&&heavy?'很长很长的合成测试成员名字ABCDEFGHIJKLMN0123456789':`模拟成员${String(i+1).padStart(2,'0')}`}));
 const messages=empty?[]:Array.from({length:annual?12*n*3:n*8},(_,i)=>({id:`msg-${i}`,user:members[i%n].id,time:new Date(2026,annual?Math.floor(i/(n*3)):2,1+Math.floor(i/n)%25,2+(i%n)%22,i%60).getTime(),text:`合成消息${i}：请检查石头的轨道和版本回归。`,type:'文本',mentions:[],reply:undefined}));
 const labels=Object.fromEntries(messages.map((m,i)=>[m.id,['日常交流','游戏组队','技术研究','生活趣事','故障调试','抽象对话','午饭讨论','随手记录','其他'][i%9]]));
 const names=members.map(m=>m.id), nodes=names.map((id,i)=>({id,partners:[names[(i+1)%n]],incoming:i+4,outgoing:4,starts:i%3,reach:i+3}));
 const pairs=empty?[]:names.slice(0,6).map((a,i)=>({a,b:names[(i+1)%n],count:12-i,mutual:i%2===0,inferred:2,samples:messages[i]?[{id:messages[i].id}]:[]}));
 const sentence='这是一段完全合成的测试说明：所有人物、引述与内容均为虚构数据，目的是验证长文本自然换行、分页及完整性。';
 const ai={topics:{labels,events:empty?[]:Array.from({length:4},(_,i)=>({title:`合成热点${i+1}`,summary:repeat(sentence,heavy?4:1)}))},roles:{cards:empty?[]:members.map((m,i)=>({id:m.id,title:`测试称号${i+1}`+(heavy&&i===3?repeat('超长标题',12):''),position:`成员定位${i+1}。`+repeat(sentence,heavy&&i===5?26:1),tags:['测试标签甲','测试标签乙','测试标签丙'],review:`独立观点${i+1}。`+repeat(sentence,heavy?2:1)}))},fun:{article:empty?'':repeat('这是一篇虚构报告的完整正文。'+sentence,heavy?12:3),classics:messages.slice(0,6).map((m,i)=>({label:`合成语录${i+1}`,id:m.id})),speeches:Array.from({length:10},(_,i)=>`合成颁奖词${i+1}。`+sentence),comments:members.map((m,i)=>({id:m.id,text:`测试锐评${i+1}。`+sentence})),awards:{awards:empty?[]:members.slice(0,6).map((m,i)=>({title:`合成奖项${i+1}`,winners:[m.id],citation:repeat(sentence,heavy?6:2)}))}}};
 if(annual)ai.annual={narrative:repeat(sentence,heavy?8:4),months:Object.fromEntries(Array.from({length:12},(_,i)=>[`2026-${String(i+1).padStart(2,'0')}`,`月结${i+1}。`+repeat(sentence,heavy?5:1)])),ending:'合成年度寄语。',perMember:members.map((m,i)=>({user:m.id,line:`年度样本${i+1}。`+repeat(sentence,heavy?2:1)})),awards:{awards:members.slice(0,6).map((m,i)=>({title:`年度合成奖项${i+1}`,winners:[m.id],citation:repeat(sentence,heavy?6:2)}))},tang:missing?{note:'暂未完成评选'}:{winner:names[3],title:'合成岩石研究员',reason:repeat('完全虚构的获奖理由。'+sentence,heavy?8:3),radar:{抽象程度:88,原创能力:72,传染能力:76,单位消息唐度:92,正经反差:68,精神内核:83},scenes:[],quote:{id:'msg-1'},behaviors:[],differences:'测试',citation:'合成颁奖词全文',nominees:[]}};
 if(annual&&!missing) {
   const tang=ai.annual.tang;
   tang.candidateScores=[{user:tang.winner,radar:tang.radar},
     {user:names[0],radar:{抽象程度:97,原创能力:72,传染能力:79,单位消息唐度:70,正经反差:92,精神内核:90}},
     {user:names[1],radar:{抽象程度:97,原创能力:67,传染能力:98,单位消息唐度:80,正经反差:80,精神内核:95}}];
   // Synthetic only: distinct scores for all other active members so the
   // printable card layout is exercised without any real model calls.
   ai.annual.memberRadars={rows:names.filter(id=>!tang.candidateScores.some(r=>r.user===id)).map((id,i)=>({
     user:id,radar:{抽象程度:45+i%40,原创能力:52+(i*7)%40,传染能力:35+(i*9)%55,
       单位消息唐度:55+(i*3)%40,正经反差:33+(i*8)%62,精神内核:60+(i*5)%36},evidence:[]})),failed:[]};
 }
 const roster=avatarJpeg?members.map((m,i)=>({id:m.id,name:m.name,avatar:i%4===0||i%4===3?'https://wx.qlogo.cn/mock/valid':i%4===1?'https://wx.qlogo.cn/mock/missing':''})):undefined;
 if(avatarJpeg && members[2]) members[2].name='👩‍🔬模拟头像空缺';
 if(avatarJpeg && annual&&!missing&&heavy) {members[3].name='<超长合成测试获奖成员名字ABCDEFGHIJKLMN0123456789>';roster[3].avatar='https://wx.qlogo.cn/mock/missing';}
 let reportNames;
 if(process.env.REPORT_NAMES_FIXTURE==="1"&&annual&&!missing){
   reportNames=Object.fromEntries(members.map((m,i)=>[m.id,{reportName:`映射昵称${String(i+1).padStart(2,'0')}`}]));
   ai.annual.narrative="成员1和成员2参与了虚构活动。"+ai.annual.narrative;
   ai.annual.yearRefs={"成员1":names[0],"成员2":names[1]};
   ai.annual.months["2026-01"]="成员1发起虚构讨论。"+ai.annual.months["2026-01"];
   ai.annual.monthRefs={"2026-01":{"成员1":names[2]}};
   ai.annual.awards.memberRefs={"成员1":names[4]};
   ai.annual.awards.awards[0].citation="成员1获得模拟奖项。"+ai.annual.awards.awards[0].citation;
   ai.annual.tang.memberRefs={"成员1":names[3]};
   ai.annual.tang.reason="成员1获得年度荣誉。"+ai.annual.tang.reason;
 }
 return {reportNames,roster,messages,members,network:{nodes,pairs},ai,start:annual?'2026-01-01':'2026-03-01',end:annual?'2026-12-31':'2026-03-31',groupName:name,style:'合成测试',hasBackground:background,progress(){}};
}
const scenarios=[['range', {n:10}],['annual',{name:'唐人街',annual:true,n:10,background:true}],['heavy',{name:'唐人街',annual:true,n:24,background:true,heavy:true}],['missing',{name:'普通群・超超超长名称ABCDEFGHIJKLMN0123456789用来测试标题换行',annual:true,n:10,missing:true}],['empty',{name:'普通群',n:1,empty:true}]];
for(const [id,opts] of scenarios){const r=await buildReport(fixture(opts));let html=reportHtml(r);if(avatarModule){const data=await avatarModule.resolveAvatars(r.avatarSources,{
  fetchImpl:async url=>url.endsWith('/valid')?new Response(avatarJpeg,{headers:{'content-type':'image/jpeg'}}):new Response(null,{status:404}),
  decode:bytes=>'data:image/jpeg;base64,'+bytes.toString('base64')});html=avatarModule.embedAvatars(html,data);}
  await fs.writeFile(`${folder}/${id}.html`,html);await fs.writeFile(`${folder}/${id}.json`,JSON.stringify(r));console.log(id,r.memberCards.length,r.statAwards.length,r.awards.length,r.annualAwards.length)}
