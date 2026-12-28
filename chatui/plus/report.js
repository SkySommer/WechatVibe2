// One-page A4 landscape PDF composition. Everything is assembled locally from
// the already-loaded analysis state — no model calls, no network. The HTML is
// printed by the desktop shell via printToPDF.
import {overviewOf} from "./annual.js";
import {radarSvg} from "./tang.js";
import {analysisTextOf} from "./mentions.js";

const COLORS = ["#14ae83","#6494ec","#f1ab55","#a582ed","#e67d8b","#49b7cf","#94b857","#ce8460"];
const escape = v => String(v ?? "").replace(/[&<>"']/g, c =>
  ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const compact = n => n >= 10000 ? (n/10000).toFixed(1)+"万" : String(n||0);

export function buildReport(source) {
  const {messages,members,network,ai} = source;
  const annual = !!ai?.annual;
  const who = id => members.find(m=>m.id===id)?.name || "未知成员";
  const nameOf = id => escape(who(id));
  // Topic shares come from the stored label map — one pass, no tokenizing.
  const labels = ai?.topics?.labels || {};
  const topicCounts = new Map();
  for (const m of messages) {
    const label = labels[m.id];
    if (label) topicCounts.set(label,(topicCounts.get(label)||0)+1);
  }
  const labeled = [...topicCounts.values()].reduce((s,n)=>s+n,0);
  const topics = [...topicCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,n])=>
    ({name:escape(name),n,pct:labeled ? (100*n/labeled).toFixed(1) : "0.0"}));
  const counts = new Map();
  for (const m of messages) counts.set(m.user,(counts.get(m.user)||0)+1);
  const ranking = [...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8)
    .map(([id,n])=>({name:nameOf(id),n}));
  const known = new Set(members.map(m=>m.id));
  const pairs = (network?.pairs || []).filter(p=>p.count>=2 && known.has(p.a) && known.has(p.b))
    .slice(0,6).map(p=>({a:nameOf(p.a),b:nameOf(p.b),count:p.count,mutual:!!p.mutual}));
  const roles = (ai?.roles?.cards || []).slice(0,6).map(c=>({
    name:nameOf(c.id), title:escape(c.title), position:escape(c.position),
    tags:(c.tags||[]).slice(0,3).map(escape)}));
  const quoteLine = id => {
    const m = messages.find(x=>x.id===id);
    return m ? {text:escape((analysisTextOf(m) || "[非文本]").slice(0,80)),who:nameOf(m.user)} : null;
  };
  const classics = (ai?.fun?.classics || []).slice(0,4).flatMap(c => {
    const line = quoteLine(c.id);
    return line ? [{label:escape(c.label),...line}] : [];
  });
  const awards = (ai?.fun?.awards?.awards || []).slice(0,4).map(a=>({
    title:escape(a.title), winners:a.winners.map(nameOf).join("、"),
    citation:escape(a.citation)}));
  const annualAwards = (ai?.annual?.awards?.awards || []).slice(0,4).map(a=>({
    title:escape(a.title), winners:a.winners.map(nameOf).join("、"),
    citation:escape(a.citation)}));
  const stats = overviewOf(messages);
  const tang = annual && ai.annual.tang && !ai.annual.tang.note && !ai.annual.tang.unavailable ?
    {...ai.annual.tang, winnerName: nameOf(ai.annual.tang.winner)} : null;
  const range = `${source.start} 至 ${source.end}`;
  const fileName = annual && source.start.slice(0,4) === source.end.slice(0,4) ?
    `${source.groupName}_${source.start.slice(0,4)}年度群聊总结.pdf` :
    `${source.groupName}_${source.start}至${source.end}_群聊分析.pdf`;
  return {
    kind: annual ? "annual" : "range", groupName: escape(source.groupName || "群聊"),
    range, stats, topics, events:(ai?.topics?.events || []).slice(0,4)
      .map(e=>({title:escape(e.title),summary:escape(e.summary)})),
    ranking, pairs, roles, classics, awards, annualAwards,
    funArticle: escape(ai?.fun?.article || ""), style: escape(source.style || ""),
    annual: annual ? {
      narrative: escape(ai.annual.narrative || ""),
      months: Object.entries(ai.annual.months || {}).sort().slice(0,12)
        .map(([k,s])=>({key:escape(k),summary:escape(s)})),
      perMember: (ai.annual.perMember || []).slice(0,8).map(r=>({
        name:nameOf(r.user),line:escape(r.line)})),
      ending: escape(ai.annual.ending || ""),
      motto: !!source.hasBackground,
      tang,
    } : null,
    fileName: fileName.replace(/[\\/:*?"<>|\r\n]/g,""),
  };
}

function ringStyle(topics) {
  const total = topics.reduce((s,t)=>s+t.n,0) || 1;
  let sum = 0;
  return topics.map((t,i)=>{ const from = sum/total*100; sum += t.n;
    return `${COLORS[i%COLORS.length]} ${from}% ${sum/total*100}%`; }).join(",") || "#888 0 100%";
}

function networkSvg(pairs,members) {
  const names = [...new Set(pairs.flatMap(p=>[p.a,p.b]))].slice(0,10);
  if (!names.length) return "";
  const w = 300, h = 168, cx = w/2, cy = h/2, r = Math.min(cx,cy)-26;
  const pos = new Map(names.map((n,i)=>{
    const a = Math.PI*2*i/names.length - Math.PI/2;
    return [n,[cx+Math.cos(a)*r, cy+Math.sin(a)*r]]; }));
  const maxCount = Math.max(...pairs.map(p=>p.count),1);
  const edges = pairs.map(p=>{
    const a = pos.get(p.a), b = pos.get(p.b);
    if (!a || !b) return "";
    return `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="#14ae83" stroke-opacity="${p.mutual?0.75:0.4}" stroke-width="${(1+2*p.count/maxCount).toFixed(2)}"/>`;
  }).join("");
  const dots = names.map(n=>{
    const [x,y] = pos.get(n);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#14ae83"/>`+
      `<text x="${x.toFixed(1)}" y="${(y+14).toFixed(1)}" text-anchor="middle" font-size="9" fill="currentColor">${n.length>6?n.slice(0,5)+"…":n}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${w} ${h}" class="rp-net">${edges}${dots}</svg>`;
}

export function reportHtml(r) {
  const stat = (label,value)=>`<div class="rp-tile"><strong>${escape(value)}</strong><span>${escape(label)}</span></div>`;
  const tiles = [
    stat("消息总量",compact(r.stats.消息总量)),stat("活跃成员",r.stats.活跃成员+" 人"),
    stat("活跃天数",r.stats.活跃天数+" 天"),stat("日均",compact(r.stats.日均)+" 条"),
    stat("月均",compact(r.stats.月均)+" 条"),stat("最活跃时段",r.stats.最活跃时段)].join("");
  const ring = r.topics.length ? `<div class="rp-ring" style="background:conic-gradient(${ringStyle(r.topics)})"><div class="rp-ring-center">${compact(r.topics.reduce((s,t)=>s+t.n,0))}<small> 条已归类</small></div></div>` : "";
  const topicRows = r.topics.map((t,i)=>`<div class="rp-row"><span class="rp-dot" style="background:${COLORS[i%COLORS.length]}"></span><span class="rp-row-name">${t.name}</span><span class="rp-row-n">${t.n} · ${t.pct}%</span></div>`).join("") || `<p class="rp-empty">该时段暂无话题归类。</p>`;
  const events = r.events.map(e=>`<div class="rp-event"><strong>${e.title}</strong><p>${e.summary}</p></div>`).join("") || "";
  const rankRows = r.ranking.map(x=>`<div class="rp-row"><span class="rp-row-name">${x.name}</span><span class="rp-row-n">${x.n}</span></div>`).join("");
  const roleCards = r.roles.map(c=>`<div class="rp-role"><strong>${c.name}</strong><em>${c.title}</em><p>${c.position}</p><div class="rp-tags">${c.tags.map(t=>`<span>${t}</span>`).join("")}</div></div>`).join("") || `<p class="rp-empty">尚未生成人物卡片。</p>`;
  const pairRows = r.pairs.map(p=>`<div class="rp-row"><span class="rp-row-name">${p.a} × ${p.b}</span><span class="rp-row-n">${p.count} 次${p.mutual?" · 双向":""}</span></div>`).join("");
  const awardCards = r.awards.map(a=>`<div class="rp-award"><strong>✦ ${a.title}</strong><em>${a.winners}</em><p>${a.citation}</p></div>`).join("") || `<p class="rp-empty">暂无动态奖项。</p>`;
  const classicRows = r.classics.map(c=>`<div class="rp-quote"><em>${c.label}</em>${c.text}<span>—— ${c.who}</span></div>`).join("");
  // 年度专属区：唐达人最高视觉优先级 + 年度众生相 + 年度奖项。信息过多时提取
  // 重点（月度小结与成员一句话不进版面），保证单页不溢出。
  const annualBand = !r.annual ? "" : `
    <section class="rp-annual">
      ${r.annual.tang ? `
      <div class="rp-tang">
        <div class="rp-tang-head"><span class="rp-tang-kicker">✦ 年度头号大奖</span><h3>年度唐达人</h3>
          <strong>${r.annual.tang.winnerName}</strong><em>${r.annual.tang.title}</em></div>
        <p class="rp-tang-reason">${escape(r.annual.tang.reason)}</p>
        <div class="rp-tang-radar">${radarSvg(r.annual.tang.radar)}</div>
      </div>` : `<div class="rp-tang rp-tang-miss"><span class="rp-tang-kicker">✦ 年度头号大奖</span><p>暂未完成「年度唐达人」评选。</p></div>`}
      <div class="rp-annual-right">
        <div class="rp-narrative"><h4>年度众生相</h4><p>${r.annual.narrative}</p></div>
        <div class="rp-annual-awards"><h4>年度奖项</h4>${r.annualAwards.map(a=>`<div class="rp-award"><strong>✦ ${a.title}</strong><em>${a.winners}</em><p>${a.citation}</p></div>`).join("") || `<p class="rp-empty">暂无年度奖项。</p>`}</div>
      </div>
    </section>`;
  const footer = `
    <footer class="rp-footer">
      <span>数据覆盖：${escape(r.range)} · ${compact(r.stats.消息总量)} 条消息 · ${r.stats.活跃成员} 位成员${r.stats.消息总量 ? "" : " · 该时段暂无记录"}</span>
      <span>生成时间 ${new Date().toLocaleString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})} · 本报告由本地统计与已缓存分析结果排版，无新增模型调用</span>
      ${r.annual?.motto ? `<span class="rp-motto">生活既已如此，何不当个唐人？</span>` : ""}
    </footer>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${r.groupName} 群聊分析报告</title><style>
@page {size: A4 landscape; margin: 0}
* {box-sizing: border-box; margin: 0}
html,body {width:297mm; height:209.5mm; overflow:hidden; background:#fff; color:#1c2b26;
  font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif; font-size:8.6pt; line-height:1.45}
.page {height:100%; display:flex; flex-direction:column; padding:7mm 9mm; gap:3mm}
header {display:flex; align-items:baseline; gap:5mm; border-bottom:0.6mm solid #14ae83; padding-bottom:2mm}
header h1 {font-size:14pt; color:#0d6b4f; white-space:nowrap}
header .rp-range {font-size:8pt; color:#5b6f68}
.rp-tiles {display:flex; gap:3mm; margin-left:auto}
.rp-tile {border:0.3mm solid #d8e5df; border-radius:2mm; padding:1.2mm 3mm; text-align:center; min-width:16mm}
.rp-tile strong {display:block; font-size:11pt}
.rp-tile span {font-size:6.8pt; color:#5b6f68}
main {flex:1; min-height:0; display:grid; grid-template-columns:1fr 1fr; grid-template-rows:auto 1fr 1fr; gap:3mm}
.rp-annual {grid-column:1/-1; display:flex; gap:4mm; border:0.6mm solid #c9a227; border-radius:2.5mm;
  background:linear-gradient(120deg, rgb(201 162 39 / .12), transparent 55%); padding:3mm 4mm; min-height:0}
.rp-tang {flex:0 0 46mm; display:flex; flex-direction:column; gap:1mm}
.rp-tang-head h3 {font-size:13pt; color:#a07d15; line-height:1.1}
.rp-tang-kicker {font-size:6.8pt; color:#a07d15; font-weight:600}
.rp-tang-head strong {font-size:12pt}
.rp-tang-head em {font-size:8.6pt; color:#a07d15; font-style:normal}
.rp-tang-reason {font-size:7.6pt; color:#5b6f68}
.rp-tang-radar svg {width:40mm; height:auto}
.rp-tang-miss {color:#5b6f68}
.rp-annual-right {flex:1; min-width:0; display:flex; flex-direction:column; gap:1.5mm}
.rp-narrative p {display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden}
.rp-annual-awards {display:grid; grid-template-columns:1fr 1fr; gap:2mm; min-height:0}
section.rp-panel {border:0.3mm solid #d8e5df; border-radius:2.5mm; padding:2.5mm 3mm; min-height:0; overflow:hidden}
section.rp-panel h3 {font-size:9.5pt; color:#0d6b4f; margin-bottom:1.5mm; white-space:nowrap}
.rp-flex {display:flex; gap:3mm; min-height:0}
.rp-ring {width:30mm; aspect-ratio:1; border-radius:50%; display:grid; place-items:center; flex:0 0 auto}
.rp-ring-center {width:72%; height:72%; border-radius:50%; background:#fff; display:grid; place-items:center;
  text-align:center; font-size:9pt; font-weight:600; color:#0d6b4f}
.rp-ring-center small {font-weight:400; font-size:6.8pt}
.rp-col {flex:1; min-width:0}
.rp-row {display:flex; align-items:center; gap:1.5mm; padding:0.6mm 0; border-bottom:0.2mm solid #eef4f1}
.rp-dot {width:2mm; height:2mm; border-radius:50%; flex:0 0 auto}
.rp-row-name {flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.rp-row-n {color:#5b6f68; font-variant-numeric:tabular-nums; white-space:nowrap}
.rp-event {margin-bottom:1.5mm; padding-left:2mm; border-left:0.6mm solid #14ae83}
.rp-event p {display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; color:#3c4f48; font-size:7.8pt}
.rp-role {display:inline-block; width:calc(50% - 1.5mm); vertical-align:top; border:0.3mm solid #d8e5df; border-radius:2mm; padding:1.5mm 2mm; margin-bottom:1.5mm}
.rp-role em {display:block; color:#0d6b4f; font-style:normal; font-size:8pt}
.rp-role p {font-size:7.4pt; color:#3c4f48; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.rp-tags span {display:inline-block; border:0.2mm solid #d8e5df; border-radius:1mm; padding:0 1mm; font-size:6.8pt; color:#5b6f68; margin:0.5mm 0.5mm 0 0}
.rp-net {width:100%; max-height:34mm}
.rp-award {border:0.3mm solid #e3d9b8; border-radius:2mm; padding:1.5mm 2mm; background:rgb(201 162 39 / .06); margin-bottom:1.5mm}
.rp-award strong {color:#a07d15}
.rp-award em {font-style:normal; margin-left:1.5mm; font-size:7.8pt}
.rp-award p {font-size:7.4pt; color:#3c4f48; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden}
.rp-quote {border-bottom:0.2mm solid #eef4f1; padding:0.8mm 0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.rp-quote em {color:#0d6b4f; font-style:normal; margin-right:1.5mm; font-size:7pt}
.rp-quote span {color:#5b6f68; font-size:7pt}
.rp-month {margin-bottom:1.2mm; padding-left:2mm; border-left:0.6mm solid #14ae83}
.rp-month p {display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; font-size:7.4pt; color:#3c4f48}
.rp-person {display:inline-block; width:calc(50% - 1.5mm); border-bottom:0.2mm solid #eef4f1; padding:0.6mm 0; vertical-align:top}
.rp-person strong {margin-right:1.5mm}
.rp-person span {color:#3c4f48; font-size:7.4pt}
.rp-article {display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden}
.rp-empty {color:#5b6f68}
.rp-footer {display:flex; align-items:center; gap:4mm; border-top:0.3mm solid #d8e5df; padding-top:1.5mm;
  font-size:6.8pt; color:#5b6f68}
.rp-footer span:nth-child(2) {margin-left:auto}
.rp-motto {color:#a07d15; font-weight:600}
</style></head><body><div class="page">
<header><h1>${r.groupName}${r.annual ? " · 年度群聊总结" : " · 群聊分析"}</h1>
<span class="rp-range">${escape(r.range)}${r.style ? " · "+r.style : ""}</span>
<div class="rp-tiles">${tiles}</div></header>
<main>
${annualBand}
<section class="rp-panel"><h3>话题占比与热点</h3><div class="rp-flex">${ring}
<div class="rp-col">${topicRows}</div></div>${events}</section>
<section class="rp-panel"><h3>核心成员与人物定位</h3><div class="rp-flex"><div class="rp-col">${rankRows}</div>
<div class="rp-col">${roleCards}</div></div></section>
<section class="rp-panel"><h3>社交关系网络</h3>${networkSvg(r.pairs,r.ranking)}${pairRows}</section>
<section class="rp-panel"><h3>趣味奖项 · 经典语录${r.funArticle ? " · 群聊锐评" : ""}</h3>
${awardCards}${classicRows}${r.funArticle ? `<p class="rp-article">${r.funArticle}</p>` : ""}</section>
</main>
${footer}
</div></body></html>`;
}
