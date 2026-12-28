import {memberKey, avatar, clean, el, quote, sample, stats} from "./roles.js";
import {analysisTextOf} from "./mentions.js";
import {analyzeAwards, renderAwards} from "./awards.js";

export function awards(people,ctx) {
  const list = [];
  function pick(title,metric,unit,threshold,getLine) {
    const winner = people.reduce((best,p) => metric(p) > metric(best) ? p : best,people[0]);
    if (!winner || metric(winner)<threshold) return;
    const winners = people.filter(p => metric(p) === metric(winner));
    list.push({title, winners:winners.map(p=>p.member), basis:metric(winner)+unit,
      line:getLine(winner) || winner.example || winner.lines[0]});
  }
  pick("群聊话痨",p=>p.lines.length," 条发言",5,p=>p.phrase);
  pick("深夜守护者",p=>p.night," 条凌晨发言（0–5 时）",2,p=>p.midnight);
  pick("晨间播报员",p=>p.early," 条清晨发言（5–8 时）",2,p=>p.morning);
  pick("一口气说完",p=>p.streak," 条连续发言",4,p=>p.last);
  pick("表情包大户",p=>p.stickers," 条表情消息",3,p=>p.sticker);
  pick("链接搬运工",p=>p.links," 条链接消息",2,p=>p.link);
  pick("群聊复读机",p=>p.times," 次重复同一句话",3,p=>p.phrase);
  pick("话题发动机",p=>p.info.带动 || 0," 人次加入发起的对话（间隔十分钟分段）",3,p=>p.lines[0]);
  pick("最受关注成员",p=>p.info.被动 || 0," 次收到互动（含推测）",3,p=>p.phrase);
  const pair = ctx.network.pairs.find(p => p.mutual && p.count>=3);
  if (pair) {
    const winners = ctx.members.filter(m => m.id===pair.a || m.id===pair.b);
    const line = ctx.messages.find(m => m.id===pair.samples?.[0]?.id);
    if (line && winners.length===2) list.push({title:"高频互动搭档",winners,
      basis:pair.count+" 次互动（其中推测 "+pair.inferred+" 次）",line});
  }
  return list;
}

const categories = ["金句","经典片段","搞笑对话","个人特色","口头禅","群内梗","认真争论","话题转折"];
// Use a bounded selection of consecutive windows, favouring longer discussions.
function highlights(messages,people) {
  const groups = [];
  let current;
  for (let i=0;i<messages.length;i++) {
    if (!i || messages[i].time-messages[i-1].time>600000) {
      current = {index:i,count:0};
      groups.push(current);
    }
    current.count++;
  }
  const starts = new Set(sample(messages.map((_,i)=>i),10).map(i=>Math.max(0,i-2)));
  for (const g of groups.sort((a,b)=>b.count-a.count).slice(0,5)) starts.add(g.index+Math.floor(g.count/2));
  for (const p of people.slice(0,6)) if (p.phrase) starts.add(messages.indexOf(p.phrase));
  const selected = new Set();
  for (const start of starts) for (let i=Math.max(0,start-1);i<Math.min(messages.length,start+4);i++) {
    if (analysisTextOf(messages[i]).trim()) selected.add(i);
  }
  return [...selected].sort((a,b)=>a-b);
}

export async function analyze(ctx) {
  const people = await stats(ctx), list = awards(people,ctx);
  if (ctx.messages.length<5 || people.length<2) throw Error("至少需要两人、五条消息才能生成群聊众生相");
  const names = new Map(ctx.members.map(m => [m.id,m.name]));
  const picks = highlights(ctx.messages,people);
  const sampleLine = m => [names.get(m.user),clean(analysisTextOf(m),90)];
  const prompt = `用简体中文写群聊众生相（${ctx.style}，350字内），结合话题、接梗、组局、技术支持、互动组合和独有语言文化，末句总结全群。为每个奖项按顺序撰写一句具体生动的善意颁奖词。仅用给出的材料，证据不足就略过，不编造引语、不推断现实关系。经典片段只选样本中的行号，每类至多一条，可选类型：${categories.join("、")}。仅返回 {"article":"文章","speeches":["颁奖词"],"classics":[{"label":"金句","index":0}]}。`;
  ctx.progress("整理颁奖词与群聊记忆");
  const prior = ctx.prior;
  const data = (prior?.size===ctx.messages.length && prior.draft) || await ctx.ask("fun",prompt,{
    历史群画像:clean(ctx.groupProfile?.summary,200),
    奖项:list.map(a=>[a.title,a.winners.map(m=>m.name),a.basis,sampleLine(a.line)]),
    主要成员:people.slice(0,12).map(({info:i})=>[i.昵称,i.发言,i.话题,i.互动对象,i.高频词]),
    样本:picks.map(i=>[i,...sampleLine(ctx.messages[i])])
  });
  const article = clean(data?.article,1000);
  if (!article || !Array.isArray(data.speeches) || data.speeches.length !== list.length ||
    data.speeches.some(s=>!clean(s)) || !Array.isArray(data.classics)) throw Error("颁奖结果不完整，请重试");
  const classics = [];
  for (const c of data.classics) {
    const index = Number(c?.index);
    if (!picks.includes(index) || !categories.includes(c.label) ||
        classics.some(v=>v.label===c.label || v.id===ctx.messages[index].id)) continue;
    classics.push({label:c.label,id:ctx.messages[index].id});
  }

  const earlier = new Map(prior?.comments?.map(c=>[c.id,c]));
  const comments = [];
  const roles = new Map(ctx.ai.roles?.cards?.map(c=>[c.id,c]));
  const remaining = [];
  for (const p of people) {
    const cached = earlier.get(p.member.id);
    if (cached?.key===memberKey(p)) { comments.push(cached); continue; }
    const role = roles.get(p.member.id);
    const review = !role?.key || role.key===memberKey(p) ? role?.review : null;
    if (review && ctx.style === "幽默锐评版") comments.push({id:p.member.id,key:memberKey(p),text:review});
    else if (p.lines.length < 5 || !p.example) comments.push({id:p.member.id,key:memberKey(p),text:`留下 ${p.lines.length} 条消息，样本有限。`});
    else remaining.push(p);
  }
  for (let i=0;i<remaining.length;i+=12) {
    await ctx.checkpoint?.({size:ctx.messages.length,draft:data,comments});
    ctx.progress("撰写成员短评 "+(i+1)+" / "+remaining.length);
    const batch = remaining.slice(i,i+12);
    const result = await ctx.ask("comments",`按顺序为每人写一句简体中文短评，${ctx.style}，根据具体样本和统计，不虚构，限40字，返回 {"comments":["短评"]}`,
      batch.map(p=>[p.member.name,p.info.高频词,p.info.互动对象,p.info.话题,clean(analysisTextOf(p.phrase||p.example))]));
    if (!Array.isArray(result?.comments) || result.comments.length !== batch.length ||
      result.comments.some(s=>!clean(s))) throw Error("成员短评不完整，请重试");
    batch.forEach((p,j)=>comments.push({id:p.member.id,key:memberKey(p),text:clean(result.comments[j])}));
  }
  // Dynamic awards degrade independently: a model failure here keeps the rest
  // of the fun page and shows a retry note instead of failing the tab.
  let dynamic;
  try { dynamic = await analyzeAwards({...ctx,annual:false}); }
  catch (error) { dynamic = {awards:[],error:String(error?.message || error).slice(0,80)}; }
  return {article,comments,speeches:data.speeches.map(s=>clean(s,120)),classics,style:ctx.style,
    awards:dynamic};
}

export async function render(root,ctx) {
  const box = el("div","pc-fun");
  root.replaceChildren(box);
  const people = await stats(ctx).catch(error => {
    if (ctx.signal?.aborted) return [];
    throw error;
  });
  if (ctx.signal?.aborted) return;
  const list = awards(people,ctx);
  const ai = ctx.ai.fun?.style === ctx.style ? ctx.ai.fun : null;
  const names = new Map(ctx.members.map(m => [m.id,m.name]));
  box.append(el("h2","","群聊颁奖礼"),el("div","pc-kicker",
    `${people.length} 位发言者   /   ${ctx.messages.length} 条消息   /   ${list.length} 个奖项`));
  const grid = el("div","pc-grid");
  if (!list.length) grid.append(el("p","","当前样本尚未达到颁奖条件。"));
  list.forEach((a,i) => {
    const card = el("article","pc-card");
    card.append(el("div","pc-kicker","✦  "+a.title));
    const head = el("div","pc-head");
    for (const m of a.winners.slice(0,2)) head.append(avatar(m));
    head.append(el("h3","",a.winners.map(m=>m.name).join("、")));
    card.append(head,el("div","pc-meta",a.basis));
    if (ai?.speeches[i]) card.append(el("p","pc-review",ai.speeches[i]));
    card.append(quote(ctx,a.line,names.get(a.line.user)));
    grid.append(card);
  });
  box.append(grid,el("h2","","经典语录"));
  const lines = ai?.classics?.length ? ai.classics : people.filter(p=>p.phrase).slice(0,6)
    .map(p=>({label:"口头禅候选 · "+p.times+" 次",id:p.phrase.id}));
  if (!lines.length) box.append(el("p","",ai ? "样本中未选出经典语录。" : "暂无重复短句，可使用 AI 筛选经典片段。"));
  const memories = el("div","pc-grid");
  for (const item of lines) {
    const index = ctx.messages.findIndex(m=>m.id===item.id);
    if (index<0) continue;
    const card = el("article","pc-card");
    card.append(el("div","pc-kicker",item.label));
    for (const m of ctx.messages.slice(Math.max(0,index-1),index+2)) {
      const line = quote(ctx,m,names.get(m.user));
      if (m.id !== item.id) line.classList.add("pc-context");
      card.append(line);
    }
    memories.append(card);
  }
  box.append(memories,el("h2","","群聊众生相 · "+ctx.style));
  if (!ai) { box.append(el("p","","使用 AI 生成该风格的群聊总结、成员短评与颁奖词。")); return; }
  box.append(el("p","pc-article",ai.article));
  const details = el("details");
  details.append(el("summary","","一人一句 · "+ai.comments.length+" 人"));
  ai.comments.forEach(c => details.append(el("p","",names.get(c.id)+" · "+c.text)));
  box.append(details);
  renderAwards(box,ctx,ai.awards);
}
