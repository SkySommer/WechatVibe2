// Keep all message references local. The model may only choose an index in its sample.
import {analysisTextOf, stripMentions} from "./mentions.js";
const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);
const top = (map, n = 3) => Array.from(map).sort((a,b) => b[1]-a[1]).slice(0,n);
const words = new Intl.Segmenter("zh", {granularity:"word"});
export const clean = (s, n = 80) => typeof s === "string" ? s.trim().slice(0,n) : "";
export const sample = (list,n) => list.length <= n ? list :
  Array.from({length:n}, (_,i) => list[Math.round(i*(list.length-1)/(n-1))]);

const cached = new WeakMap();
export async function stats(ctx) {
  const previous = cached.get(ctx.messages);
  if (previous && previous.network === ctx.network && previous.members === ctx.members &&
      previous.labels === ctx.ai.topics?.labels) return previous.people;
  const people = await collect(ctx);
  cached.set(ctx.messages, {network:ctx.network,members:ctx.members,labels:ctx.ai.topics?.labels,people});
  return people;
}

async function collect(ctx) {
  const people = new Map(ctx.members.map(member => [member.id, {
    member, days:new Set(), hours:new Map(), terms:new Map(), phrases:new Map(),
    topics:new Map(), intents:new Map(), emotions:new Map(), lines:[], links:0, stickers:0,
    night:0, early:0, streak:0, questions:0, particles:0, delays:0, replies:0
  }]));
  const totals = new Map();
  const nodes = new Map(ctx.network.nodes.map(node => [node.id,node]));
  let prev, run = 0, processed = 0;
  for (const m of ctx.messages) {
    if (++processed % 400 === 0) {
      await new Promise(resolve => setTimeout(resolve,0));
      if (ctx.signal?.aborted) throw new DOMException("已取消", "AbortError");
    }
    const p = people.get(m.user);
    if (!p) continue;
    const date = new Date(m.time), hour = date.getHours(), text = (m.text || "").trim();
    // Addressed @names are interaction data: statistics and samples run on the
    // precomputed analysis text (pattern + known bare-@ mentions removed), so
    // "@张三 " never becomes 口癖/高频词/标志性发言.
    const analysis = analysisTextOf(m);
    p.lines.push(m);
    p.days.add(date.toDateString());
    bump(p.hours,hour);
    const topic = ctx.ai.topics?.labels?.[m.id];
    if (typeof topic === "string" && !["未分类","其他"].includes(topic)) bump(p.topics,topic);
    if (m.intent) bump(p.intents,m.intent);
    if (typeof m.emotion === "string" && m.emotion) bump(p.emotions,m.emotion);
    run = prev?.user === m.user ? run + 1 : 1;
    if (run > p.streak) { p.streak = run; p.last = m; }
    if (prev && run === 1 && m.time-prev.time <= 120000) {
      p.delays += m.time-prev.time;
      p.replies++;
    }
    prev = m;
    if (hour < 5) { p.night++; p.midnight = m; }
    if (hour >= 5 && hour < 8) { p.early++; p.morning = m; }
    if (/https?:\/\//i.test(text) || m.type === "link") { p.links++; p.link = m; continue; }
    if (["表情","sticker","emoji","47"].includes(String(m.type)) || /^\[动画表情\]|^\[表情包\]$/.test(text)) {
      p.stickers++; p.sticker = m; continue;
    }
    if (!analysis || /^\[.{1,10}\]$/.test(analysis)) continue;
    if (/[？?]/.test(analysis)) p.questions++;
    if (/[啊啦吧呀哇呢嘛哦哈呗诶哎][！。~？!?]*$/.test(analysis)) p.particles++;
    if (analysis.length <= 24) bump(p.phrases,analysis);
    for (const {isWordLike,segment} of words.segment(analysis.slice(0,400))) {
      if (isWordLike && segment.length > 1) {
        bump(p.terms,segment);
        bump(totals,segment);
      }
    }
    if (!p.example || (analysisTextOf(p.example).length < Math.min(60,analysis.length) && analysis.length <= 80)) p.example = m;
  }
  return [...people.values()].filter(p => p.lines.length).map(p => {
    const {id,name,profile} = p.member, node = nodes.get(id);
    const [phrase,times] = top(p.phrases,1)[0] || [];
    p.phrase = times >= 2 ? p.lines.find(m => analysisTextOf(m) === phrase) : null;
    p.times = times || 0;
    const count = p.lines.length;
    const distinctive = new Map();
    for (const [word,num] of p.terms) if (num >= 2) distinctive.set(word,num*num/totals.get(word));
    p.info = {
      昵称:name, 发言:count, 占比:(count*100/ctx.messages.length).toFixed(1)+"%",
      活跃天数:p.days.size, 活跃日日均:(count/p.days.size).toFixed(1),
      活跃小时:top(p.hours).map(([h]) => h), 两分钟内平均接话秒数:p.replies ? Math.round(p.delays/p.replies/1000) : null,
      高频词:top(p.terms,6), 特征词:top(distinctive).map(([word]) => word),
      话题:top(p.topics), 反复出现:p.phrase?.text, 表情包:p.stickers, 链接:p.links,
      问号消息:p.questions, 语气词结尾:p.particles, 情绪:top(p.emotions), 意图:top(p.intents), 历史高频词:profile?.keywords?.slice(0,6),
      互动对象:node?.partners.slice(0,3).map(key => people.get(key)?.member.name).filter(Boolean) || [],
      主动:node?.outgoing, 被动:node?.incoming, 中介中心性:node?.between, 度中心性:node?.degree,
      发起:node?.starts, 带动:node?.reach, 六维:profile?.traits?.slice(0,6) ?? profile?.styleTraits ?? profile?.axes ?? profile?.dimensions, 情绪画像:profile?.mood, 画像:clean(profile?.summary,240)
    };
    return p;
  }).sort((a,b) => b.lines.length-a.lines.length);
}

const rolePrompt = '只基于给出的群内行为、已有画像和编号样本，用简体中文概括每位成员。看幽默、调侃、理性表达和群内分工，称号要结合具体内容、有辨识度，避免套话、MBTI或现实关系推断。不要复述原话。返回 {"cards":[{"index":0,"title":"独创称号","tags":["3至5个短标签"],"role":"主要作用","position":"一句话定位","style":"沟通风格","review":"善意趣味锐评","quote":0}]}。quote 是该成员最具辨识度发言的样本下标，从0开始。';
export const revision = rolePrompt;
export const memberKey = p => JSON.stringify([p.member.name,p.lines.length,p.lines.at(-1)?.id,
  p.info.互动对象,p.info.主动,p.info.被动,p.info.带动]);
export async function analyze(ctx) {
  const previous = new Map(ctx.prior?.cards.map(c=>[c.id,c]));
  const result = [];
  const eligible = (await stats(ctx)).filter(p => {
    if (p.lines.length < 5 || !p.example) return false;
    const card = previous.get(p.member.id);
    if (card?.key !== memberKey(p)) return true;
    result.push(card);
    return false;
  });
  const cardValid = card => card && clean(card.title) && Array.isArray(card.tags) &&
    card.tags.filter(t=>clean(t)).length>=3 && clean(card.position) &&
    clean(card.review) && clean(card.style) && clean(card.role);
  const askCards = async (group,groupSamples) => {
    const response = await ctx.ask("roles",rolePrompt,group.map((p,index) => ({
      index, ...p.info, 样本:groupSamples[index].map(m => analysisTextOf(m).slice(0,120))
    })));
    const cards = group.map((p,index) => {
      const card = response?.cards?.find?.(c => Number(c?.index) === index);
      return cardValid(card) ? card : null;
    });
    if (cards.some(card => !card)) throw Error("人物卡片格式不完整，请重试");
    return cards;
  };
  for (let i=0;i<eligible.length;i+=5) {
    ctx.progress("分析群内角色 "+(i+1)+" / "+eligible.length);
    const batch = eligible.slice(i,i+5);
    const samples = batch.map(p => sample(p.lines.filter(m => analysisTextOf(m).trim()),10));
    let cards;
    try {
      cards = await askCards(batch,samples);
    } catch (error) {
      if (ctx.signal?.aborted) throw error;
      // One malformed card used to sink the whole batch of five: re-ask each
      // member alone so a single bad card costs only its own slot.
      cards = [];
      for (const [index,p] of batch.entries()) {
        cards[index] = await askCards([p],[samples[index]]).then(single=>single[0])
          .catch(error => { if (ctx.signal?.aborted || error?.name==="AbortError") throw error; return null; });
      }
    }
    batch.forEach((p,index) => {
      const card = cards[index];
      // A member whose card is still malformed after the single retry is
      // skipped instead of failing everyone; 重新分析 can fill it in later.
      if (!card) return;
      const pick = typeof card.quote === "number" ? card.quote :
        typeof card.quote === "string" && /^\s*\d+\s*$/.test(card.quote) ? Number(card.quote) : null;
      const quote = pick !== null && samples[index][pick];
      result.push({id:p.member.id,key:memberKey(p), title:clean(card.title,24), tags:card.tags.map(t=>clean(t,10)).filter(Boolean).slice(0,5),
        position:clean(card.position), role:clean(card.role), style:clean(card.style), review:clean(card.review,120),
        quote:(quote || p.example).id});
    });
    if (i+5<eligible.length) await ctx.checkpoint?.({cards:result});
  }
  if (!result.length) throw Error("人物卡片格式不完整，请重试");
  return {cards:result};
}

export function el(tag,cls="",text="") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
export function quote(ctx,m,name) {
  const btn = el("button","pc-quote", (name ? name+" · " : "")+(m.text || "非文本消息"));
  btn.type = "button";
  btn.title = new Date(m.time).toLocaleString("zh-CN")+" · 查看原始记录";
  btn.onclick = () => ctx.locate(m.id);
  return btn;
}
export function avatar(member) {
  const frame = el("div","pc-avatar",Array.from(member.name || "群")[0]);
  let src;
  try {
    const url = new URL(member.avatar,location.href);
    if (member.avatar && !url.username && !url.password &&
        (["http:","https:","blob:"].includes(url.protocol) || url.href.startsWith("data:image/"))) src = url.href;
  } catch { /* Keep initials for malformed avatar links. */ }
  if (src) {
    const img = el("img");
    img.alt = "";
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.src = src;
    img.onerror = () => img.remove();
    frame.append(img);
  }
  return frame;
}
export async function render(root,ctx) {
  const grid = el("div","pc-grid");
  root.replaceChildren(grid);
  const people = await stats(ctx).catch(error => {
    if (ctx.signal?.aborted) return [];
    throw error;
  });
  const ai = new Map(ctx.ai.roles?.cards?.map(c => [c.id,c]));
  if (!people.length) grid.append(el("p","","此时段暂无成员发言。"));
  let offset = 0;
  const more = el("button","pc-more","查看更多成员");
  more.onclick = () => {
    more.remove();
    for (const p of people.slice(offset,offset+24)) {
      const {member,info} = p, candidate = ai.get(member.id);
      const c = candidate?.key===memberKey(p) ? candidate : null;
      const card = el("article","pc-card");
      const head = el("div","pc-head"), copy = el("div");
      copy.append(el("div","pc-kicker",member.name+" · "+info.发言+" 条 · "+info.占比),
        el("h3","",c?.title || (info.发言 < 5 || !p.example ? "样本不足" : "活跃于 "+info.活跃小时[0]+" 时")));
      head.append(avatar(member),copy);
      const tags = el("div","pc-tags");
      for (const label of c?.tags || info.特征词) tags.append(el("span","",label));
      card.append(head,tags);
      if (c) card.append(el("p","",c.position));
      const selected = p.lines.find(m => m.id === c?.quote) || p.phrase || p.example;
      if (selected) card.append(quote(ctx,selected));
      const topics = info.话题.map(([t])=>t);
      card.append(el("p","pc-meta",(topics.length ? "常聊  "+topics.join(" · ") : "高频词  "+(info.高频词.map(([w])=>w).join(" · ") || "暂无"))+
        "\n常互动  "+(info.互动对象.join(" · ") || "暂无")));
      if (c?.review) card.append(el("p","pc-review",c.review));
      const details = el("details");
      details.append(el("summary","","查看角色详情"));
      if (c) details.append(el("p","",c.role+" · "+c.style));
      details.append(el("p","pc-meta",`活跃 ${info.活跃天数} 天 · 活跃日日均 ${info.活跃日日均} 条
近邻接话均耗时 ${info.两分钟内平均接话秒数 ?? "—"} 秒（两分钟内）
发起话题 ${info.发起 ?? 0} 次 · 主动 ${info.主动 ?? 0} · 被动 ${info.被动 ?? 0}
表情包 ${p.stickers} · 链接 ${p.links} · 问号消息 ${p.questions}`));
      if (p.phrase) details.append(el("p","","口头禅候选 · "+p.times+" 次"),quote(ctx,p.phrase));
      if (info.画像) details.append(el("p","",info.画像));
      card.append(details);
      grid.append(card);
    }
    offset += 24;
    if (offset < people.length) grid.append(more);
  };
  more.onclick();
}
