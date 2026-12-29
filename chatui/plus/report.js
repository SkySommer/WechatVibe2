// A4 landscape PDF composition. Everything is assembled locally from the
// already-loaded analysis state — no model calls, no network. The layout flows
// across as many pages as the content needs (no single-page constraint).
import {overviewOf,legacyAnnualMemberRefs} from "./annual.js";
import {memberRadarMap} from "./member-tang.js";
import {radarSvg, dimensionLeaders, canRefreshScores, legacyTangMemberRefs} from "./tang.js";
import {analysisTextOf} from "./mentions.js";
import {clean, stats as rolesStats} from "./roles.js";
import {awards as fixedAwards} from "./fun.js";
import {awardRefsFor} from "./awards.js";
import {hasMemberRefs,renderMemberRefs} from "./report-member-refs.js";
import {reportTheme, displayCaption, instituteMark, scene, medal, reportCss} from "./report-design.js";

const COLORS = ["#354ab5","#e15b35","#688b4b","#d7ae37","#8c5da3","#24928e","#b75e72","#7e7565"];
const MEMBER_COLORS = ["#284b91","#9d431c","#40633d","#804d86","#8b641d","#24716d"];
const memberColor = name => MEMBER_COLORS[Array.from(name).reduce((h,c)=>(h*31+c.codePointAt(0))>>>0,0)%MEMBER_COLORS.length];
const escape = v => String(v ?? "").replace(/[&<>"']/g, c =>
  ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const compact = n => n >= 10000 ? (n/10000).toFixed(1)+"万" : String(n||0);
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh-CN",{granularity:"grapheme"}) : null;
const initialOf = name => {
  const raw = String(name || "").trim();
  return escape((segmenter ? segmenter.segment(raw)[Symbol.iterator]().next().value?.segment : Array.from(raw)[0]) || "?");
};
const avatarMarker = index => Number.isInteger(index) && index>=0 ? `<!--wv-report-avatar:${index}-->` : "";


export async function buildReport(source) {
  const {messages,network,ai} = source;
  const members=source.reportNames ? source.members.map(m=>({...m,name:source.reportNames[m.id]?.reportName || m.baseName || m.name})) : source.members;
  const annual = !!ai?.annual;
  const who = id => members.find(m=>m.id===id)?.name || "未知成员";
  const nameOf = id => escape(who(id));
  const displayNames=new Map([...(source.roster||[]).map(m=>[m.id,source.reportNames?.[m.id]?.reportName || m.name]),...members.map(m=>[m.id,m.name])]);
  let unresolvedRefs=0;
  const prose=(text,refs)=>renderMemberRefs(text,refs,id=>displayNames.get(id),()=>unresolvedRefs++);
  const safeProse=(text,refs)=>escape(prose(text,refs));
  // Original award aliases can be recovered exactly for a complete, unchanged
  // legacy range when cross-feature context contains no other alias namespace.
  // Never guess a legacy annual/month/tang mapping: resumed passes can number
  // the very same member differently.
  let legacyAwardRefs;
  const refsForAwards=(value,kind)=>{
    if(value?.memberRefs)return value.memberRefs;
    if(!source.cacheComplete?.[kind] || !(value?.awards||[]).some(a=>[a.title,a.reason,a.citation].some(hasMemberRefs)))return undefined;
    const foreign=kind==="annual"?Object.values(ai?.annual?.months||{}):(ai?.topics?.events||[]).flatMap(e=>[e.title,e.summary]);
    if(foreign.some(hasMemberRefs))return undefined;
    return legacyAwardRefs ||= awardRefsFor(messages,network);
  };
  const legacyAnnual=source.cacheComplete?.annual && ai?.annual && (!ai.annual.yearRefs || Object.keys(ai.annual.months||{}).some(k=>!ai.annual.monthRefs?.[k])) ?
    legacyAnnualMemberRefs(messages,ai.annual) : {};
  const yearRefs=ai?.annual?.yearRefs || legacyAnnual.yearRefs;
  const monthRefs={...legacyAnnual.monthRefs,...ai?.annual?.monthRefs};
  const funRefs=refsForAwards(ai?.fun?.awards,"fun"),annualAwardRefs=refsForAwards(ai?.annual?.awards,"annual");
  // Match current roster by stable member id, not alias or cached display name.
  // URLs are kept separately from HTML; the desktop host embeds only verified
  // local thumbnails after the save dialog. Empty/missing slots stay initials.
  const roster = new Map((source.roster || []).map(m=>[m.id,m]));
  const byMember = new Map(members.map(m=>[m.id,m]));
  const avatarSources = [], avatarIndexes = new Map();
  function avatarIndex(id) {
    if (avatarIndexes.has(id)) return avatarIndexes.get(id);
    const current=roster.get(id), cached=byMember.get(id);
    const urls=[...new Set([current?.avatar,...(Array.isArray(current?.avatarCandidates)?current.avatarCandidates:[]),
      cached?.avatar,...(Array.isArray(cached?.avatarCandidates)?cached.avatarCandidates:[])]
      .filter(url=>typeof url==="string" && url.length<=2048 && /^https?:\/\//i.test(url)))].slice(0,4);
    if (!urls.length || avatarSources.length>=500) return null;
    const index=avatarSources.length;
    avatarIndexes.set(id,index);avatarSources.push(urls);
    return index;
  }
  // Topic shares come from the stored label map — one pass, no tokenizing.
  const labels = ai?.topics?.labels || {};
  const topicCounts = new Map();
  for (const m of messages) {
    const label = labels[m.id];
    if (label) {const name=prose(label,ai?.topics?.labelRefs?.[m.id]);topicCounts.set(name,(topicCounts.get(name)||0)+1);}
  }
  const labeled = [...topicCounts.values()].reduce((s,n)=>s+n,0);
  const topics = [...topicCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,n])=>
    ({name:escape(name),n,pct:labeled ? (100*n/labeled).toFixed(1) : "0.0"}));
  const counts = new Map();
  for (const m of messages) counts.set(m.user,(counts.get(m.user)||0)+1);
  const known = new Set(members.map(m=>m.id));
  const pairs = (network?.pairs || []).filter(p=>p.count>=2 && known.has(p.a) && known.has(p.b))
    .slice(0,6).map(p=>({a:nameOf(p.a),b:nameOf(p.b),count:p.count,mutual:!!p.mutual}));
  const quoteLine = id => {
    const m = messages.find(x=>x.id===id);
    return m ? {text:escape((analysisTextOf(m) || "[非文本]").slice(0,80)),who:nameOf(m.user)} : null;
  };
  const classics = (ai?.fun?.classics || []).flatMap(c => {
    const line = quoteLine(c.id);
    return line ? [{label:escape(c.label),...line}] : [];
  });
  const awards = (ai?.fun?.awards?.awards || []).map(a=>({
    title:safeProse(a.title,funRefs), winners:a.winners.map(nameOf).join("、"),
    citation:safeProse(a.citation,funRefs)}));
  const annualAwards = (ai?.annual?.awards?.awards || []).map(a=>({
    title:safeProse(a.title,annualAwardRefs), winners:a.winners.map(nameOf).join("、"),
    citation:safeProse(a.citation,annualAwardRefs)}));
  // 趣味分析固定奖项（本地统计评定）全量入版，AI 颁奖词按生成顺序对齐。
  const people = await rolesStats({messages,members,network,ai,progress:source.progress});
  const speeches = (ai?.fun?.speeches || []).map(s=>safeProse(clean(s,120)));
  const statAwards = fixedAwards(people, {network,members,messages}).map((a,i)=>({
    title:escape(a.title), winners:a.winners.map(m=>escape(m.name)).join("、"),
    basis:escape(a.basis),
    line:(()=>{ const m=a.line; return m ? {text:escape((analysisTextOf(m)||"[非文本]").slice(0,60)), who:nameOf(m.user)} : null; })(),
    speech:speeches[i] || "",
  }));
  const stats = overviewOf(messages);
  const tangRefs=ai?.annual?.tang?.memberRefs || (source.cacheComplete?.annual ? legacyTangMemberRefs(messages,ai?.annual?.tang) : undefined);
  const tang = annual && ai.annual.tang && !ai.annual.tang.note && !ai.annual.tang.unavailable && !ai.annual.tang.error && ai.annual.tang.winner ?
    {...ai.annual.tang,title:safeProse(ai.annual.tang.title,tangRefs),
      reason:prose(ai.annual.tang.reason,tangRefs), winnerName: nameOf(ai.annual.tang.winner),
      winnerAvatarIndex: avatarIndex(ai.annual.tang.winner), winnerInitial: initialOf(who(ai.annual.tang.winner)),
      leaders: dimensionLeaders(ai.annual.tang).map(row=>({...row,winners:row.winners.map(nameOf)})),
      canRefreshScores: canRefreshScores(ai.annual.tang)} : null;
  const range = `${source.start} 至 ${source.end}`;
  const fileName = annual && source.start.slice(0,4) === source.end.slice(0,4) ?
    `${source.groupName}_${source.start.slice(0,4)}年度群聊总结.pdf` :
    `${source.groupName}_${source.start}至${source.end}_群聊分析.pdf`;
  // Full per-member cards: everyone with an attributable id except the phantom
  // unknown, merging local counts with roles/portrait titles and annual lines.
  const radarById = annual ? memberRadarMap(ai.annual) : new Map();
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
      avatarIndex:avatarIndex(id), initial:initialOf(name),
      days:daysById.get(id)?.size || 0,
      ...(annual ? {radar:radarById.get(id)?.radar || null,radarInsufficient:!!radarById.get(id)?.insufficient} : {}),
      title:safeProse(card?.title || ""), position:safeProse(card?.position || ""),
      tags:(card?.tags || []).slice(0,3).map(s=>safeProse(s)),
      review:safeProse(card?.review || ""),
      line:safeProse(lineById.get(id) || "",yearRefs),
      comment:safeProse(commentById.get(id) || ""),
    }];
  });
  return {
    avatarSources, theme: reportTheme(source), kind: annual ? "annual" : "range", groupName: escape(source.groupName || "群聊"),
    range, stats, topics, events:(ai?.topics?.events || []).slice(0,4)
      .map(e=>({title:safeProse(e.title,e.titleRefs),summary:e.summaryParts?.length ? e.summaryParts.map(p=>safeProse(p.text,p.refs)).join(" ") : safeProse(e.summary,e.summaryRefs)})),
    ranking:[...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8)
      .map(([id,n])=>({name:nameOf(id),n})),
    pairs, classics, awards, annualAwards, statAwards,
    awardsNote: escape(ai?.annual?.awards?.note || ""),
    awardsError: escape(ai?.annual?.awards?.error || ""),
    funAwardsNote: escape(ai?.fun?.awards?.note || ""),
    funAwardsError: escape(ai?.fun?.awards?.error || ""),
    memberCards,
    funArticle: safeProse(ai?.fun?.article || ""), style: escape(source.style || ""),
    annual: annual ? {
      narrative: safeProse(ai.annual.narrative || "",yearRefs),
      months: Object.entries(ai.annual.months || {}).sort()
        .map(([k,s])=>({key:escape(k),summary:safeProse(s,monthRefs[k])})),
      perMember: (ai.annual.perMember || []).map(r=>({
        name:nameOf(r.user),line:safeProse(r.line,yearRefs)})),
      ending: safeProse(ai.annual.ending || "",yearRefs),
      motto: reportTheme(source) === "tang",
      tang,
    } : null,
    unresolvedMemberRefs: unresolvedRefs,
    fileName: fileName.replace(/[\\/:*?"<>|\r\n]/g,""),
  };
}

// Same displayed topic values and denominator as the existing report, now
// outlined in a vector donut so print colors stay crisp without rasterization.
function ringSvg(topics) {
  const total = topics.reduce((s,t)=>s+t.n,0) || 1;
  let offset = 0;
  const circles = topics.map((t,i)=>{
    const len = t.n/total*100;
    const circle = `<circle cx="60" cy="60" r="48" fill="none" stroke="${COLORS[i%COLORS.length]}" stroke-width="17" pathLength="100" stroke-dasharray="${len} ${100-len}" stroke-dashoffset="${-offset}" transform="rotate(-90 60 60)"/>`;
    offset += len;
    return circle;
  }).join("");
  return `<svg viewBox="0 0 120 120" role="img" aria-label="话题占比">${circles}</svg>`;
}

function networkSvg(pairs) {
  // Keep the baseline selection of displayed nodes. Numeric keys and a full
  // legend avoid abbreviated names colliding at the edge of the vector plot.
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
    return `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${p.mutual?"#284b91":"#73877c"}" stroke-opacity="${p.mutual?0.75:0.4}" stroke-width="${(1+2*p.count/maxCount).toFixed(2)}"/>`;
  }).join("");
  const dots = names.map((n,i)=>{
    const [x,y] = pos.get(n);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10" fill="${memberColor(n)}" stroke="#fff" stroke-width="1.5"/>`+
      `<text x="${x.toFixed(1)}" y="${(y+3.5).toFixed(1)}" text-anchor="middle" font-size="10" fill="#fff" font-weight="bold">${String(i+1).padStart(2,"0")}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${w} ${h}" class="rp-net" role="img" aria-label="社交关系网络">${edges}${dots}</svg><div class="rp-net-legend">${names.map((n,i)=>`<span><b>${String(i+1).padStart(2,"0")}</b>${n}</span>`).join("")}</div>`;
}

export function reportHtml(r) {
  const themed = r.theme === "tang";
  const caption = label => displayCaption(label,themed);
  let sectionNumber = 0;
  const head = (label, art="", suffix="") => `<div class="rp-section-head"><span class="rp-section-no">${String(++sectionNumber).padStart(2,"0")}</span><h3>${caption(label)}${suffix}</h3>${themed && art ? scene(art):""}</div>`;
  const longClass = (...values) => values.flat().join("").length > 450 ? " rp-long" : "";
  // Explicit short two-card rows make Chromium pagination deterministic.
  // Long entries stay in normal block flow and can fragment within a paragraph.
  const cardRows = (cards, asArray=false) => {
    const rows = []; let pending = [];
    const flush = () => { if(pending.length) rows.push(`<div class="rp-card-row${pending.length===1?" rp-single":""}">${pending.join("")}</div>`); pending=[]; };
    for(const item of cards) {
      if (/class="rp-(?:member|award) rp-(?:long|wide-card)"/.test(item)) {flush(); rows.push(item);}
      else {pending.push(item); if(pending.length===2)flush();}
    }
    flush(); return asArray ? rows : rows.join("");
  };
  const memberClass = c => {const n=[c.name,c.title,c.position,...c.tags,c.review,c.line,c.comment].join("").length;return n>(c.radar?620:800) ? " rp-long" : n>280 ? " rp-wide-card" : "";};
  const withHeading = (label, cards, fallback="") => {
    const [first,...rest] = cardRows(cards,true);
    const title=`<h4>${caption(label)}</h4>`;
    if (!first) return title+fallback;
    // Avoid title-only pages without keeping a genuinely oversized card atomic.
    return first.includes('rp-long"') ? title+first+rest.join("") : `<div class="rp-keep-start">${title}${first}</div>${rest.join("")}`;
  };
  const awardCard = a => `<div class="rp-award${longClass(a.title,a.winners,a.citation)}"><strong>✦ ${a.title}</strong><em>${a.winners}</em><p>${a.citation}</p></div>`;
  const stat = (label,value)=>`<div class="rp-tile"><strong>${escape(value)}</strong><span>${caption(label)}</span></div>`;
  const tiles = [
    stat("消息总量",compact(r.stats.消息总量)),stat("活跃成员",r.stats.活跃成员+" 人"),
    stat("活跃天数",r.stats.活跃天数+" 天"),stat("日均",compact(r.stats.日均)+" 条"),
    stat("月均",compact(r.stats.月均)+" 条"),stat("最活跃时段",r.stats.最活跃时段)].join("");
  const ring = r.topics.length ? `<div class="rp-ring">${ringSvg(r.topics)}<div class="rp-ring-center">${compact(r.topics.reduce((s,t)=>s+t.n,0))}<small> 条已归类</small></div></div>` : "";
  const topicRows = r.topics.map((t,i)=>`<div class="rp-row"><span class="rp-dot" style="background:${COLORS[i%COLORS.length]}"></span><span class="rp-row-name">${t.name}</span><span class="rp-row-n">${t.n} · ${t.pct}%</span></div>`).join("") || `<p class="rp-empty">该时段暂无话题归类。</p>`;
  const events = r.events.map(e=>`<div class="rp-event"><strong>${e.title}</strong><p>${e.summary}</p></div>`).join("");
  const pairRows = r.pairs.map(p=>`<div class="rp-row"><span class="rp-row-name">${p.a} × ${p.b}</span><span class="rp-row-n">${p.count} 次${p.mutual?" · 双向":""}</span></div>`).join("");
  const awardCards = r.awards.map(awardCard);
  const classicRows = r.classics.map(c=>`<div class="rp-quote"><em>${c.label}</em>${c.text}<span>—— ${c.who}</span></div>`).join("");
  const months = () => r.annual?.months?.length ? `
    <section class="rp-panel">${head("月度小结","discuss")}
      ${r.annual.months.map(m=>`<div class="rp-month"><strong>${m.key}</strong><p>${m.summary}</p></div>`).join("")}
    </section>` : "";
  const people = () => r.annual?.perMember?.length ? `
    <section class="rp-panel">${head("成员一句话年度总结")}
      ${r.annual.perMember.map(p=>`<div class="rp-person"><strong>${p.name}</strong><span>${p.line}</span></div>`).join("")}
    </section>` : "";
  const leaders = r.annual?.tang?.leaders || [];
  // A6 strip for normal names; wrap to two rows for long/tied names without truncation.
  const wideDimensions = leaders.some(row=>row.winners.join("、").length>34);
  const dimensionRows = wideDimensions ? [leaders.slice(0,3),leaders.slice(3)] : [leaders];
  const dimensionBand = !r.annual?.tang ? "" : leaders.length ? `
      <div class="rp-dimension-awards${leaders.every(row=>row.winners.join("、").length<160)?" rp-dimension-keep":""}">
        <div class="rp-keep-start"><h4>年度六维单项冠军</h4><p class="rp-dimension-note">终评候选人中各维度最高分 · AI 趣味评价 · 满分 100</p>
        <div class="rp-dimension-row${wideDimensions?"":" rp-dimension-six"}">${dimensionRows[0].map(dimensionCard).join("")}</div></div>
        ${wideDimensions?`<div class="rp-dimension-row">${dimensionRows[1].map(dimensionCard).join("")}</div>`:""}
      </div>` : `<div class="rp-dimension-awards"><h4>年度六维单项冠军</h4><p class="rp-empty">暂无候选人完整六维评分。请在年度总结页点击「${r.annual.tang.canRefreshScores?"本页 AI 分析":"重新分析"}」补充评分后重新导出。</p></div>`;
  function dimensionCard(row) {
    return `<div class="rp-dimension-card"><span>${escape(row.dim)}${row.winners.length>1?" · 并列第一":""}</span><strong>${row.winners.map(name=>`<span class="rp-dimension-winner">${name}</span>`).join("")}</strong><b>${escape(row.score)}<small> / 100</small></b></div>`;
  }
  const annualBand = !r.annual ? "" : `
    <section class="rp-annual">
      ${r.annual.tang ? `
      <div class="rp-tang${String(r.annual.tang.reason||"").length<700 ? " rp-tang-compact":""}">
        <div class="rp-tang-head">${themed ? medal():""}<span class="rp-avatar rp-avatar-winner" data-initial="${r.annual.tang.winnerInitial}">${avatarMarker(r.annual.tang.winnerAvatarIndex)}</span><div><span class="rp-tang-kicker">✦ 年度头号大奖</span><h3>${themed?"唐人街年度最高荣誉 · 年度唐达人":"年度唐达人"}</h3>
          <strong>${r.annual.tang.winnerName}</strong><em>${r.annual.tang.title}</em></div></div>
        <p class="rp-tang-reason">${escape(r.annual.tang.reason)}</p>
        <div class="rp-tang-radar">${radarSvg(r.annual.tang.radar)}</div>
      </div>` : `<div class="rp-tang rp-tang-miss"><span class="rp-tang-kicker">✦ 年度头号大奖</span><p>暂未完成「年度唐达人」评选。</p></div>`}
      ${dimensionBand}
      <div class="rp-annual-right">
        <div class="rp-narrative"><h4>${caption("年度众生相")}</h4><p>${r.annual.narrative}</p></div>
        <div class="rp-annual-awards">${withHeading("年度奖项",r.annualAwards.map(awardCard),`<p class="rp-empty">${r.awardsError ? "年度奖项生成失败（"+r.awardsError+"），重新分析可重试。" : r.awardsNote || "暂无年度奖项。"}</p>`)}</div>
      </div>
    </section>`;
  function memberOverview(c) {
    const title=c.title ? `<em>${c.title}</em>` : "";
    const position=c.position ? `<p class="rp-member-line">${c.position}</p>` : "";
    const tags=c.tags.length ? `<div class="rp-tags">${c.tags.map(t=>`<span>${t}</span>`).join("")}</div>` : "";
    const tail=(c.review ? `<p class="rp-member-line">${c.review}</p>` : "")+
      (c.line ? `<p class="rp-member-line rp-member-annual">年度：${c.line}</p>` : "")+
      (c.comment ? `<p class="rp-member-line rp-member-comment">${c.comment}</p>` : "");
    if(!r.annual)return title+position+tags+tail;
    if(!c.radar)return title+position+tags+`<p class="rp-member-radar-note">${c.radarInsufficient?"六维唐度 · 素材不足，未评分":"六维唐度 · 暂无评分，请在年度总结页补评"}</p>`+tail;
    const chart=`<div class="rp-tang-radar rp-member-radar"><strong>年度六维唐度</strong>${radarSvg(c.radar)}<span>AI 趣味评价 · 满分 100</span></div>`;
    // Flow genuinely long text independently rather than forcing it into a
    // narrow grid alongside an indivisible chart.
    const wide=memberClass(c)===" rp-wide-card";
    const compact=(c.position+title+c.tags.join("")).length<=190;
    const left=wide?title+position+tags+tail:compact?title+position+tags:title;
    return `<div class="rp-member-overview${left?"":" rp-radar-only"}">${left?`<div class="rp-member-overview-copy">${left}</div>`:""}${chart}</div>`+(wide?"":(compact?"":position+tags)+tail);
  }
  const memberCards = cardRows(r.memberCards.map(c=>`
    <div class="rp-member${memberClass(c)}" style="--member-accent:${memberColor(c.name)}">
      <div class="rp-member-head"><span class="rp-avatar" data-initial="${c.initial}">${avatarMarker(c.avatarIndex)}</span><strong>${c.name}</strong><span>${c.n} 条 · ${c.days} 天</span></div>
      ${memberOverview(c)}
    </div>`),true);
  const lastMember = memberCards.pop() || "";
  const footer = `
    <footer class="rp-footer">${themed?scene("move"):""}<div class="rp-footer-copy">
      <span>所选统计范围：${escape(r.range)} · ${compact(r.stats.消息总量)} 条消息 · ${r.stats.活跃成员} 位成员${r.stats.消息总量 ? "" : " · 该时段暂无记录"}</span>
      <span>生成时间 ${new Date().toLocaleString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})} · 本报告由本地统计与已缓存分析结果排版，无新增模型调用</span>
      ${r.unresolvedMemberRefs ? `<span>旧版分析中部分匿名编号缺少可核实的成员对应关系，已使用「某位成员」保留原意；重新分析可恢复具体昵称。</span>` : ""}
      ${r.annual?.motto ? `<span class="rp-motto">生活既已如此，何不当个唐人？</span>` : ""}
    </div></footer>`;
  const year = /^(\d{4})-.* 至 \1-/.exec(r.range)?.[1] || "";
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><title>${r.groupName} 群聊分析报告</title><style>
${reportCss}
</style></head><body class="${r.annual?"annual":"range"}${themed?" tang":""}">
<header><div class="rp-masthead"><div>
<p class="rp-kicker">${themed?"唐人街研究院 · 群体行为观察中心":"WECHATVIBE / REPORT"}</p>
<h1>${themed?(r.annual?(year?year+" 年度群体行为研究公报":"年度群体行为研究公报"):"群体行为研究报告"):(r.groupName+(r.annual ? " · 年度群聊总结" : " · 群聊分析"))}</h1>
<span class="rp-range">${themed?r.groupName+" · ":""}${escape(r.range)}${r.style ? " · "+r.style : ""}</span>
${themed?`<span class="rp-brand-note">虚构机构出品 · 仅供研究对象内部传阅</span>`:""}
</div>${themed?instituteMark()+scene("push"):""}</div>
<div class="rp-tiles">${tiles}</div></header>
<main>
${annualBand}
<section class="rp-panel">${head("话题占比与热点","fall")}<div class="rp-flex">${ring}
<div class="rp-col">${topicRows}</div></div>${events}</section>
<section class="rp-panel">${head("社交关系网络")}${r.pairs.length?`<div class="rp-network-layout"><div class="rp-network-figure">${networkSvg(r.pairs)}</div><div class="rp-col">${pairRows}</div></div>`:""}</section>
<section class="rp-panel rp-wide">${head("趣味颁奖 · 经典语录"+(r.funArticle?" · 群聊锐评":""),"discuss")}
${r.statAwards.length ? `<div class="rp-award-grid">${withHeading("统计奖项 · 依本地数据评定（全部）",r.statAwards.map(a=>`<div class="rp-award${longClass(a.title,a.winners,a.basis,a.speech,a.line?.text)}"><strong>✦ ${a.title}</strong><em>${a.winners}</em>
<span class="rp-basis">${a.basis}</span>${a.speech ? `<p>${a.speech}</p>` : ""}${a.line ? `<div class="rp-quote"><em>样本</em>${a.line.text}<span>—— ${a.line.who}</span></div>` : ""}</div>`))}</div>` : ""}
<div class="rp-award-grid">${withHeading("动态奖项 · AI 依数据生成（全部）",awardCards,`<p class="rp-empty">${r.funAwardsError ? "动态奖项生成失败（"+r.funAwardsError+"），重新分析可重试。" : r.funAwardsNote || "暂无动态奖项。"}</p>`)}</div>
${r.funAwardsError ? `<p class="rp-empty">动态奖项生成失败（${r.funAwardsError}），重新分析可重试。</p>` : r.funAwardsNote ? `<p class="rp-empty">${r.funAwardsNote}</p>` : ""}
${classicRows.length ? `<h4>${caption("经典语录")}</h4>${classicRows}` : ""}
${r.funArticle ? `<h4>${caption("群聊锐评")}</h4><p class="rp-article">${r.funArticle}</p>` : ""}
</section>
${months()}${people()}
<section class="rp-panel rp-all-members">${head("全体成员分析","",`（除未知成员外 · ${r.memberCards.length} 人）`)}
<div class="rp-mgrid">${memberCards.join("")}<div class="rp-report-ending${lastMember.includes('rp-long"')?" rp-ending-long":""}">${lastMember}${footer}</div></div></section>
</main>
</body></html>`;
}
