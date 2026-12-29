// A4 landscape PDF composition. Everything is assembled locally from the
// already-loaded analysis state — no model calls, no network. The layout flows
// across as many pages as the content needs (no single-page constraint).
import {overviewOf} from "./annual.js";
import {radarSvg} from "./tang.js";
import {analysisTextOf} from "./mentions.js";
import {clean, stats as rolesStats} from "./roles.js";
import {awards as fixedAwards} from "./fun.js";

const COLORS = ["#14ae83","#6494ec","#f1ab55","#a582ed","#e67d8b","#49b7cf","#94b857","#ce8460"];
const escape = v => String(v ?? "").replace(/[&<>"']/g, c =>
  ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const compact = n => n >= 10000 ? (n/10000).toFixed(1)+"万" : String(n||0);

export async function buildReport(source) {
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
  const classics = (ai?.fun?.classics || []).flatMap(c => {
    const line = quoteLine(c.id);
    return line ? [{label:escape(c.label),...line}] : [];
  });
  const awards = (ai?.fun?.awards?.awards || []).map(a=>({
    title:escape(a.title), winners:a.winners.map(nameOf).join("、"),
    citation:escape(a.citation)}));
  const annualAwards = (ai?.annual?.awards?.awards || []).map(a=>({
    title:escape(a.title), winners:a.winners.map(nameOf).join("、"),
    citation:escape(a.citation)}));
  // 趣味分析固定奖项（本地统计评定）全量入版，AI 颁奖词按生成顺序对齐。
  const people = await rolesStats({messages,members,network,ai,progress:source.progress});
  const speeches = (ai?.fun?.speeches || []).map(s=>escape(clean(s,120)));
  const statAwards = fixedAwards(people, {network,members,messages}).map((a,i)=>({
    title:escape(a.title), winners:a.winners.map(m=>escape(m.name)).join("、"),
    basis:escape(a.basis),
    line:(()=>{ const m=a.line; return m ? {text:escape((analysisTextOf(m)||"[非文本]").slice(0,60)), who:nameOf(m.user)} : null; })(),
    speech:speeches[i] || "",
  }));
  const stats = overviewOf(messages);
  const tang = annual && ai.annual.tang && !ai.annual.tang.note && !ai.annual.tang.unavailable ?
    {...ai.annual.tang, winnerName: nameOf(ai.annual.tang.winner)} : null;
  const range = `${source.start} 至 ${source.end}`;
  const fileName = annual && source.start.slice(0,4) === source.end.slice(0,4) ?
    `${source.groupName}_${source.start.slice(0,4)}年度群聊总结.pdf` :
    `${source.groupName}_${source.start}至${source.end}_群聊分析.pdf`;
  // Full per-member cards: everyone with an attributable id except the phantom
  // unknown, merging local counts with roles/portrait titles and annual lines.
  const cardById = new Map((ai?.roles?.cards || []).map(c=>[c.id,c]));
  const lineById = new Map((ai?.annual?.perMember || []).map(r=>[r.user,r.line]));
  const commentById = new Map((ai?.fun?.comments || []).map(c=>[c.id,c.text]));
  const daysById = new Map();
  for (const m of messages) {
    const key = new Date(m.time).toDateString();
    const set = daysById.get(m.user) || new Set();
    set.add(key);
    daysById.set(m.user,set);
  }
  const memberCards = [...counts.entries()].sort((a,b)=>b[1]-a[1]).flatMap(([id,n])=>{
    if (!id || id === "unknown") return [];
    const name = who(id);
    if (!name || name === "未知成员") return [];
    const card = cardById.get(id);
    return [{
      name:nameOf(id), n,
      days:daysById.get(id)?.size || 0,
      title:escape(card?.title || ""), position:escape(card?.position || ""),
      tags:(card?.tags || []).slice(0,3).map(escape),
      review:escape(card?.review || ""),
      line:escape(lineById.get(id) || ""),
      comment:escape(commentById.get(id) || ""),
    }];
  });
  return {
    kind: annual ? "annual" : "range", groupName: escape(source.groupName || "群聊"),
    range, stats, topics, events:(ai?.topics?.events || []).slice(0,4)
      .map(e=>({title:escape(e.title),summary:escape(e.summary)})),
    ranking, pairs, roles, classics, awards, annualAwards, statAwards,
    awardsNote: escape(ai?.annual?.awards?.note || ""),
    awardsError: escape(ai?.annual?.awards?.error || ""),
    funAwardsNote: escape(ai?.fun?.awards?.note || ""),
    funAwardsError: escape(ai?.fun?.awards?.error || ""),
    memberCards,
    funArticle: escape(ai?.fun?.article || ""), style: escape(source.style || ""),
    annual: annual ? {
      narrative: escape(ai.annual.narrative || ""),
      months: Object.entries(ai.annual.months || {}).sort()
        .map(([k,s])=>({key:escape(k),summary:escape(s)})),
      perMember: (ai.annual.perMember || []).map(r=>({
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

function networkSvg(pairs) {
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
  const events = r.events.map(e=>`<div class="rp-event"><strong>${e.title}</strong><p>${e.summary}</p></div>`).join("");
  const rankRows = r.ranking.map(x=>`<div class="rp-row"><span class="rp-row-name">${x.name}</span><span class="rp-row-n">${x.n}</span></div>`).join("");
  const roleCards = r.roles.map(c=>`<div class="rp-role"><strong>${c.name}</strong><em>${c.title}</em><p>${c.position}</p><div class="rp-tags">${c.tags.map(t=>`<span>${t}</span>`).join("")}</div></div>`).join("") || `<p class="rp-empty">尚未生成人物卡片。</p>`;
  const pairRows = r.pairs.map(p=>`<div class="rp-row"><span class="rp-row-name">${p.a} × ${p.b}</span><span class="rp-row-n">${p.count} 次${p.mutual?" · 双向":""}</span></div>`).join("");
  const awardCards = r.awards.map(a=>`<div class="rp-award"><strong>✦ ${a.title}</strong><em>${a.winners}</em><p>${a.citation}</p></div>`).join("") ||
    `<p class="rp-empty">${r.funAwardsError ? "动态奖项生成失败（"+r.funAwardsError+"），重新分析可重试。" :
      r.funAwardsNote || "暂无动态奖项。"}</p>`;
  const classicRows = r.classics.map(c=>`<div class="rp-quote"><em>${c.label}</em>${c.text}<span>—— ${c.who}</span></div>`).join("");
  const months = r.annual?.months?.length ? `
    <section class="rp-panel"><h3>月度小结</h3>
      ${r.annual.months.map(m=>`<div class="rp-month"><strong>${m.key}</strong><p>${m.summary}</p></div>`).join("")}
    </section>` : "";
  const people = r.annual?.perMember?.length ? `
    <section class="rp-panel"><h3>成员一句话年度总结</h3>
      ${r.annual.perMember.map(p=>`<div class="rp-person"><strong>${p.name}</strong><span>${p.line}</span></div>`).join("")}
    </section>` : "";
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
        <div class="rp-annual-awards"><h4>年度奖项</h4>${r.annualAwards.map(a=>`<div class="rp-award"><strong>✦ ${a.title}</strong><em>${a.winners}</em><p>${a.citation}</p></div>`).join("") ||
          `<p class="rp-empty">${r.awardsError ? "年度奖项生成失败（"+r.awardsError+"），重新分析可重试。" :
            r.awardsNote || "暂无年度奖项。"}</p>`}</div>
      </div>
    </section>`;
  const memberCards = r.memberCards.map(c=>`
    <div class="rp-member">
      <div class="rp-member-head"><strong>${c.name}</strong><span>${c.n} 条 · ${c.days} 天</span></div>
      ${c.title ? `<em>${c.title}</em>` : ""}
      ${c.position ? `<p class="rp-member-line">${c.position}</p>` : ""}
      ${c.tags.length ? `<div class="rp-tags">${c.tags.map(t=>`<span>${t}</span>`).join("")}</div>` : ""}
      ${c.review ? `<p class="rp-member-line">${c.review}</p>` : ""}
      ${c.line ? `<p class="rp-member-line rp-member-annual">年度：${c.line}</p>` : ""}
      ${c.comment ? `<p class="rp-member-line rp-member-comment">${c.comment}</p>` : ""}
    </div>`).join("");
  const footer = `
    <footer class="rp-footer">
      <span>数据覆盖：${escape(r.range)} · ${compact(r.stats.消息总量)} 条消息 · ${r.stats.活跃成员} 位成员${r.stats.消息总量 ? "" : " · 该时段暂无记录"}</span>
      <span>生成时间 ${new Date().toLocaleString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})} · 本报告由本地统计与已缓存分析结果排版，无新增模型调用</span>
      ${r.annual?.motto ? `<span class="rp-motto">生活既已如此，何不当个唐人？</span>` : ""}
    </footer>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${r.groupName} 群聊分析报告</title><style>
@page {size: A4 landscape; margin: 9mm 10mm}
* {box-sizing: border-box; margin: 0}
body {background:#fff; color:#1c2b26;
  font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif; font-size:9pt; line-height:1.55;
  overflow-wrap:anywhere}
header {display:flex; align-items:center; gap:5mm; flex-wrap:wrap; border-bottom:0.6mm solid #14ae83; padding-bottom:2.5mm}
header h1 {font-size:14pt; color:#0d6b4f; white-space:nowrap}
header .rp-range {font-size:8.5pt; color:#5b6f68}
.rp-tiles {display:flex; gap:3mm; flex-wrap:wrap; margin-left:auto}
.rp-tile {border:0.3mm solid #d8e5df; border-radius:2mm; padding:1.2mm 3mm; text-align:center; min-width:16mm; break-inside:avoid}
.rp-tile strong {display:block; font-size:11pt}
.rp-tile span {font-size:7pt; color:#5b6f68}
main {display:grid; grid-template-columns:1fr 1fr; gap:4mm; margin-top:4mm; align-items:start}
.rp-annual {grid-column:1/-1; display:flex; gap:4mm; flex-wrap:wrap; border:0.6mm solid #c9a227; border-radius:2.5mm;
  background:linear-gradient(120deg, rgb(201 162 39 / .12), transparent 55%); padding:3mm 4mm; break-inside:avoid}
.rp-tang {flex:0 0 52mm; display:flex; flex-direction:column; gap:1mm; min-width:0}
.rp-tang-head h3 {font-size:13pt; color:#a07d15; line-height:1.1}
.rp-tang-kicker {font-size:7pt; color:#a07d15; font-weight:600}
.rp-tang-head strong {font-size:12pt}
.rp-tang-head em {font-size:9pt; color:#a07d15; font-style:normal}
.rp-tang-reason {font-size:8pt; color:#5b6f68}
.rp-tang-radar svg {width:44mm; height:auto}
.rp-tang-miss {color:#5b6f68}
.rp-annual-right {flex:1; min-width:0; display:flex; flex-direction:column; gap:1.5mm}
.rp-annual-right h4 {font-size:9.5pt; color:#0d6b4f; margin-bottom:1mm; break-after:avoid}
.rp-annual-awards {display:grid; grid-template-columns:1fr 1fr; gap:2mm}
section.rp-panel {border:0.3mm solid #d8e5df; border-radius:2.5mm; padding:2.5mm 3mm; min-width:0}
section.rp-panel h3 {font-size:9.5pt; color:#0d6b4f; margin-bottom:1.5mm; break-after:avoid}
.rp-flex {display:flex; gap:3mm}
.rp-col {flex:1; min-width:0}
.rp-ring {width:30mm; aspect-ratio:1; border-radius:50%; display:grid; place-items:center; flex:0 0 auto}
.rp-ring-center {width:72%; height:72%; border-radius:50%; background:#fff; display:grid; place-items:center;
  text-align:center; font-size:9pt; font-weight:600; color:#0d6b4f}
.rp-ring-center small {font-weight:400; font-size:7pt}
.rp-row {display:flex; align-items:center; gap:1.5mm; padding:0.6mm 0; border-bottom:0.2mm solid #eef4f1; break-inside:avoid}
.rp-dot {width:2mm; height:2mm; border-radius:50%; flex:0 0 auto}
.rp-row-name {flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.rp-row-n {color:#5b6f68; font-variant-numeric:tabular-nums; white-space:nowrap}
.rp-event {margin-bottom:2mm; padding-left:2mm; border-left:0.6mm solid #14ae83; break-inside:avoid}
.rp-event strong {font-size:8.5pt}
.rp-event p {color:#3c4f48; font-size:8pt; margin-top:0.5mm}
.rp-role {display:inline-block; width:calc(50% - 1.5mm); vertical-align:top; border:0.3mm solid #d8e5df; border-radius:2mm; padding:1.5mm 2mm; margin-bottom:1.5mm; break-inside:avoid}
.rp-role em {display:block; color:#0d6b4f; font-style:normal; font-size:8.5pt}
.rp-role p {font-size:8pt; color:#3c4f48; margin-top:0.5mm}
.rp-tags span {display:inline-block; border:0.2mm solid #d8e5df; border-radius:1mm; padding:0 1mm; font-size:7pt; color:#5b6f68; margin:0.5mm 0.5mm 0 0}
.rp-net {width:100%; height:auto; margin-bottom:1.5mm}
.rp-all-members {grid-column:1/-1}
.rp-mgrid {display:grid; grid-template-columns:repeat(3,1fr); gap:2.5mm}
.rp-member {border:0.3mm solid #d8e5df; border-radius:2mm; padding:1.8mm 2.2mm; break-inside:avoid; min-width:0}
.rp-member-head {display:flex; justify-content:space-between; gap:2mm; align-items:baseline}
.rp-member-head strong {font-size:9.5pt}
.rp-member-head span {font-size:7.5pt; color:#5b6f68; font-variant-numeric:tabular-nums; white-space:nowrap}
.rp-member em {display:block; color:#0d6b4f; font-style:normal; font-size:8.5pt; margin-top:0.5mm}
.rp-member-line {font-size:7.8pt; color:#3c4f48; margin-top:0.6mm}
.rp-member-annual {color:#a07d15}
.rp-member-comment {color:#5b6f68}
/* 六维雷达（PDF 白底版式；对话框内由 annual.css 的同名类按主题着色） */
.rp-tang-radar .tang-ring {fill:none; stroke:#d8e5df; stroke-width:1}
.rp-tang-radar .tang-axis {stroke:#d8e5df; stroke-width:1}
.rp-tang-radar .tang-poly {fill:rgb(201 162 39 / .28); stroke:#c9a227; stroke-width:2}
.rp-tang-radar .tang-dot {fill:#c9a227}
.rp-tang-radar .tang-dim {font-size:11px; fill:#1c2b26}
.rp-award {border:0.3mm solid #e3d9b8; border-radius:2mm; padding:1.5mm 2mm; background:rgb(201 162 39 / .06); margin-bottom:2mm; break-inside:avoid}
.rp-award strong {color:#a07d15}
.rp-award em {font-style:normal; margin-left:1.5mm; font-size:8pt}
.rp-award p {font-size:8pt; color:#3c4f48; margin-top:0.5mm}
.rp-award .rp-basis {display:block; font-size:7.5pt; color:#5b6f68; margin-top:0.4mm}
.rp-award .rp-quote {margin-top:1mm; border-bottom:0}
.rp-award-grid {display:grid; grid-template-columns:1fr 1fr; gap:2mm}
.rp-award-grid .rp-award {margin-bottom:0}
section.rp-panel h4 {font-size:8.8pt; color:#0d6b4f; margin:2mm 0 1.5mm; break-after:avoid}
section.rp-panel h4:first-of-type {margin-top:0}
.rp-quote {border-bottom:0.2mm solid #eef4f1; padding:1mm 0; break-inside:avoid}
.rp-quote em {color:#0d6b4f; font-style:normal; margin-right:1.5mm; font-size:7.5pt}
.rp-quote span {color:#5b6f68; font-size:7.5pt}
.rp-month {margin-bottom:2mm; padding-left:2mm; border-left:0.6mm solid #14ae83; break-inside:avoid}
.rp-month strong {font-size:8.5pt}
.rp-month p {font-size:8pt; color:#3c4f48; margin-top:0.5mm}
.rp-person {border-bottom:0.2mm solid #eef4f1; padding:1mm 0; break-inside:avoid}
.rp-person strong {margin-right:1.5mm}
.rp-person span {color:#3c4f48; font-size:8pt}
.rp-article {margin-top:1.5mm}
.rp-empty {color:#5b6f68}
.rp-footer {display:flex; align-items:center; gap:4mm; flex-wrap:wrap; border-top:0.3mm solid #d8e5df; padding-top:2mm;
  margin-top:5mm; font-size:7.5pt; color:#5b6f68}
.rp-footer span:nth-child(2) {margin-left:auto}
.rp-motto {color:#a07d15; font-weight:600}
@media print {
  section.rp-panel, header, footer {break-inside:auto}
  .rp-award,.rp-event,.rp-role,.rp-quote,.rp-month,.rp-person,.rp-row,.rp-tile,.rp-annual {break-inside:avoid}
}
</style></head><body>
<header><h1>${r.groupName}${r.annual ? " · 年度群聊总结" : " · 群聊分析"}</h1>
<span class="rp-range">${escape(r.range)}${r.style ? " · "+r.style : ""}</span>
<div class="rp-tiles">${tiles}</div></header>
<main>
${annualBand}
<section class="rp-panel"><h3>话题占比与热点</h3><div class="rp-flex">${ring}
<div class="rp-col">${topicRows}</div></div>${events}</section>
<section class="rp-panel"><h3>核心成员与人物定位</h3><div class="rp-flex"><div class="rp-col">${rankRows}</div>
<div class="rp-col">${roleCards}</div></div></section>
<section class="rp-panel rp-all-members"><h3>全体成员分析（除未知成员外 · ${r.memberCards.length} 人）</h3>
<div class="rp-mgrid">${memberCards}</div></section>
<section class="rp-panel"><h3>社交关系网络</h3>${networkSvg(r.pairs)}${pairRows}</section>
<section class="rp-panel"><h3>趣味颁奖 · 经典语录${r.funArticle ? " · 群聊锐评" : ""}</h3>
${r.statAwards.length ? `<h4>统计奖项 · 依本地数据评定（全部）</h4>
<div class="rp-award-grid">${r.statAwards.map(a=>`<div class="rp-award"><strong>✦ ${a.title}</strong><em>${a.winners}</em>
<span class="rp-basis">${a.basis}</span>${a.speech ? `<p>${a.speech}</p>` : ""}${a.line ? `<div class="rp-quote"><em>样本</em>${a.line.text}<span>—— ${a.line.who}</span></div>` : ""}</div>`).join("")}</div>` : ""}
${awardCards.length || r.funAwardsError || r.funAwardsNote ? `<h4>动态奖项 · AI 依数据生成（全部）</h4>
<div class="rp-award-grid">${awardCards}</div>
${r.funAwardsError ? `<p class="rp-empty">动态奖项生成失败（${r.funAwardsError}），重新分析可重试。</p>` : r.funAwardsNote ? `<p class="rp-empty">${r.funAwardsNote}</p>` : ""}` : ""}
${classicRows.length ? `<h4>经典语录</h4>${classicRows}` : ""}
${r.funArticle ? `<h4>群聊锐评</h4><p class="rp-article">${r.funArticle}</p>` : ""}
</section>
${months}${people}
</main>
${footer}
</body></html>`;
}
