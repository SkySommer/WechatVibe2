import * as network from "./network.js";
import {el} from "./roles.js";
import * as roles from "./roles.js";
import * as topics from "./topics.js";
import * as fun from "./fun.js";
import * as summaries from "./summaries.js";

import {collect,compatible,requireRunning,attachLabels} from "./resume.js";

const tabs = {network,roles,topics,fun};
const versions = Object.fromEntries(Object.entries(tabs).map(([name,mod]) =>
  [name, (mod.revision || "") + "/" + mod.analyze.toString()]));
versions.member_summaries = summaries.revision + "/" + summaries.analyze.toString();
const labels = ["关系网络","群内角色","话题热点","趣味分析"];
// High-volume batches may run on the configured light model; its checkpoints and
// cache identity follow the light source, so heavy-model switches keep them.
const lightKeys = new Set(["topics-v1","member_summaries"]);
const day = date => new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,10);

export function openPlus(host) {
  if (document.querySelector(".wv-plus")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "wv-plus";
  dialog.innerHTML = `<header><strong></strong><nav></nav><button data-x aria-label="关闭">×</button></header>
    <section class="wp-tools">
      <input type="date" aria-label="开始日期"> 至 <input type="date" aria-label="结束日期">
      <button data-load>开始分析</button>
      <select aria-label="总结风格" hidden><option>幽默锐评版</option><option>客观分析版</option><option>温情回忆版</option></select>
      <button class="wp-ai">本页 AI 分析</button><button data-force>重新分析</button>
      <button data-stop hidden>结束分析</button>
      <button class="wp-summaries">成员摘要</button>
      <input class="wp-agent-q" type="text" maxlength="500" placeholder="深度分析：例如「这个群谁最有影响力？」" autocomplete="off" spellcheck="false">
      <button class="wp-agent">深度分析</button>
    </section>
    <div class="wp-meta" role="note"></div>
    <div role="status"></div>
    <div class="wp-agent-view" hidden></div><div class="wp-body"></div>`;
  const get = s => dialog.querySelector(s);
  const [start,end] = dialog.querySelectorAll("input");
  const style = get("select"), body = get(".wp-body"), ai = get(".wp-ai");
  const agentQ = get(".wp-agent-q"), agent = get(".wp-agent"), agentView = get(".wp-agent-view");
  const force = get("[data-force]"), stop = get("[data-stop]");
  const sum = get(".wp-summaries");
  const today = new Date(), first = new Date();
  first.setDate(today.getDate()-29);
  start.value = day(first);
  end.value = day(today);
  get("strong").textContent = host.name;
  let tab = "network", ctx, task, range, view;
  const failedBatch = new Map();
  const progress = text => get('[role=status]').textContent = text;
  let bounds, records = {}, stopping = false, automaticEnd = true;
  let starting, owned = false;
  const slot = () => tab==="fun" ? style.value : tab;
  const ready = () => progress("分析完成 · "+range+" · "+ctx.messages.length+" 条消息 · "+ctx.members.length+" 位成员"+
    (ctx.messages.length ? (records[slot()]?.partial ? " · 本页有未完成批次，可继续分析" : "") : " · 该时段暂无记录"));
  function controls() {
    for (const control of dialog.querySelectorAll("input,select,nav button,[data-load]")) control.disabled = !!task || stopping;
    ai.disabled = force.disabled = agent.disabled = sum.disabled = !!task || stopping || !ctx?.messages.length;
    agentQ.disabled = !!task || stopping;
    stop.hidden = !task && !host.requested?.() && !stopping;
    stop.disabled = stopping;
    get("[data-load]").textContent = host.requested?.() ? "更新范围" : "开始分析";
  }
  async function cache(args,signal) {
    return host.cache ? host.cache({bounds,versions,...args},signal) : {};
  }
  const compact = value => value >= 1000000 ? (value/1000000).toFixed(1)+"M" :
    value >= 1000 ? (value/1000).toFixed(1)+"k" : String(value||0);
  function renderMeta(saved) {
    const meta = get(".wp-meta");
    if (!meta) return;
    const names = Object.keys(saved.ai || {});
    const label = {network:"关系",roles:"角色",topics:"话题",fun:"趣味"};
    const cached = names.length ? names.map(name=>label[name]||name).join("/")+ " 已有缓存" : "暂无 AI 缓存";
    const usage = (saved.usage || []).reduce((sum,row)=>({calls:sum.calls+row.calls,
      in:sum.in+row.inputTokens, out:sum.out+row.outputTokens}), {calls:0,in:0,out:0});
    const tokens = usage.calls ? ` · 用量：入 ${compact(usage.in)} / 出 ${compact(usage.out)}（${usage.calls} 次）` : "";
    meta.title = (saved.usage || []).map(row =>
      `${row.feature}：入 ${compact(row.inputTokens)} / 出 ${compact(row.outputTokens)} ×${row.calls}`).join("；");
    const light = host.lightModel ? ` · 话题批次：轻量模型「${host.lightModel}」` : "";
    meta.textContent = `缓存：统计${saved.stats ? "✓" : "✗"} · ${cached}${tokens}${light}`;
  }
  async function begin(signal) {
    signal.throwIfAborted();
    if (host.start && !host.requested?.()) {
      starting = Promise.resolve(host.start()).then(ok=>{ owned = ok!==false; });
      await starting;
    }
    signal.throwIfAborted();
    if (host.requested && !host.requested()) throw Error("尚未开始分析");
  }
  async function run(fn) {
    if (task || stopping) return;
    task = new AbortController();
    controls();
    try { await fn(task.signal); }
    catch (e) {
      if (task.signal.aborted) return;
      if (e.name==="AbortError") return progress("已停止 · 已完成的批次可继续使用。");
      if (e.message==="尚未开始分析") return progress("任务正在停止或尚未开始，请等停止完成后再开始分析。");
      // Surface the concrete cause (format error text or server message) so a
      // failing provider can be diagnosed instead of hiding behind generic text.
      const detail = e.serverMessage ? "（"+e.serverMessage+"）" :
        e.status ? "（"+e.status+(e.code ? " "+e.code : "")+"）" :
        e.message ? "（"+e.message.slice(0,80)+"）" : "";
      progress("分析失败，请检查会话、模型、缓存或输出格式后重试。"+detail);
      if (ctx) ai.textContent = "重试 AI 分析";
    } finally { task = null; controls(); }
  }
  async function refresh() {
    style.hidden = tab !== "fun";
    for (const b of get("nav").children) b.classList.toggle("current",b.dataset.tab === tab);
    view?.abort();
    view = new AbortController();
    const root = document.createElement("div");
    body.replaceChildren(root);
    body.scrollTop = 0;
    ai.textContent = "本页 AI 分析";
    if (!ctx?.messages.length) return;
    const funRecord = records[style.value];
    ctx.ai.fun = funRecord && !funRecord.partial && funRecord.size===ctx.messages.length ? funRecord.value : undefined;
    const signal = view.signal;
    try {
      await tabs[tab].render(root,{...ctx,signal,style:style.value});
    } catch (error) {
      if (!signal.aborted) progress("页面生成失败，请更新范围后重试。");
    }
  }
  async function present(stats,saved) {
    const ai = {};
    records = {};
    for (const [name,record] of Object.entries(saved.ai || {})) {
      if (!compatible(record,stats)) continue;
      records[name] = record;
      if (name==="topics" || name==="roles" || (name==="network" && record.size===stats.messages.length)) ai[name] = record.value;
    }
    const members = stats.members.map(m=>({...m,profile:saved.profiles?.[m.id] || m.profile}));
    ctx = {...stats,members,ai,refresh,progress,groupProfile:saved.profiles?.[host.groupId],locate(id) {
      const row = stats.messages.find(m=>m.id===id);
      if (row) { dialog.close(); host.locate(row.cursor,id); }
    }};
    range = start.value+" 至 "+end.value;
    ready();
    await refresh();
  }

  function load(update=false,latest=false) {
    if (update && automaticEnd) end.value = day(new Date());
    if (!start.value || !end.value || end.value < start.value) return progress("请选择有效的日期范围");
    run(async signal=>{
      failedBatch.clear();
      ctx = null;
      await refresh();
      bounds = [+new Date(start.value+"T00:00:00"),+new Date(end.value+"T23:59:59.999")];
      progress("正在加载缓存…");
      const saved = await cache({action:"open",latest},signal);
      signal.throwIfAborted();
      renderMeta(saved);
      if (latest && saved.lastBounds) {
        bounds = saved.lastBounds;
        start.value = day(new Date(bounds[0]));
        end.value = day(new Date(bounds[1]));
      }
      if (saved.pending?.pages?.length) automaticEnd = false;
      if (saved.stats) await present(saved.stats,saved);
      if (!update) {
        if (saved.pending?.pages?.length) progress("已停止 · 已保存 "+saved.pending.pages.length+" 页，可继续分析");
        else if (!saved.stats) progress("等待分析 · 点击开始分析读取本机记录");
        return;
      }
      await begin(signal);
      const {pages,previous,count} = await collect(host,saved,bounds,cache,progress,signal);
      requireRunning(host,signal);
      if (previous && count===0) {
        if (previous.end !== bounds[1]) await cache({action:"save",feature:"stats",value:{...previous,end:bounds[1]}});
        else if (saved.pending?.pages?.length) await cache({action:"save",feature:"pending",value:{}});
        return ready();
      }
      progress("正在分析 · 计算互动网络…");
      const worker = new Worker(new URL("./worker.js",import.meta.url),{type:"module"});
      try {
        const result = await new Promise((resolve,reject)=>{
          worker.onmessage = e=>resolve(e.data);
          worker.onerror = reject;
          signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
          for (const page of pages) worker.postMessage({page});
          // Member portraits are per-model data; the shared stats checkpoint must
          // not embed them, so the worker only receives identity fields.
          worker.postMessage({roster:host.roster.map(({id,name,avatar})=>({id,name,avatar})),previous});
        });
        requireRunning(host,signal);
        result.token ||= crypto.randomUUID();
        result.end = bounds[1];
        await cache({action:"save",feature:"stats",value:result});
        signal.throwIfAborted();
        await present(result,saved);
      } finally { worker.terminate(); }
    });
  }
  function generate(reset) {
    if (range !== start.value+" 至 "+end.value) return progress("日期已改变，请先更新范围。");
    if (tab==="fun" && (ctx.messages.length<5 || new Set(ctx.messages.map(m=>m.user)).size<2))
      return progress("至少需要两人、五条消息才能生成群聊众生相。");
    const prior = records[slot()];
    if (!reset && prior && !prior.partial && prior.size===ctx.messages.length) return progress("已加载缓存，无需重复分析。");
    if (!host.model) return progress("本地统计可用。生成内容请先在原模型菜单中选择 API 模型。");
    if (!confirm("授权将"+range+"的本页分析素材（可能含聊天原文、昵称、画像和互动统计）分批发送至 "+host.model+"？"+(reset?"本次将跳过已有缓存。":"相同批次将优先复用缓存。"))) return;
    run(async signal=>{
      const job = tab === "fun" ? style.value : tab;
      await begin(signal);
      await attachLabels(ctx, cache, progress, signal);
      async function checkpoint(value,partial=true) {
        const record = {value,partial,token:ctx.token,size:ctx.messages.length,last:ctx.messages.at(-1).id};
        await cache({action:"save",feature:tab,style:style.value,value:record});
        records[job] = record;
        signal.throwIfAborted();
      }
      let batch = 0;
      async function ask(key,instruction,data) {
        requireRunning(host,signal);
        const detail = get("[role=status]");
        if (!detail.textContent.includes("/")) progress("正在分析 · 第 "+(batch+1)+" 批");
        batch++;
        const body = {key,instruction,data,bounds,version:versions[tab],approved:true,force:reset || failedBatch.get(job) === batch};
        if (host.lightSourceId && lightKeys.has(key)) body.tier = "light";
        const result = await host.ask(body,signal);
        signal.throwIfAborted();
        return result;
      }
      let value;
      try {
        value = await tabs[tab].analyze({...ctx,signal,ask,checkpoint,prior:reset ? undefined : prior?.value,style:style.value});
        failedBatch.delete(job);
      } catch (error) {
        if (!signal.aborted) failedBatch.set(job,batch);
        throw error;
      }
      signal.throwIfAborted();
      await checkpoint(value,false);
      ctx.ai[tab] = value;
      ready();
      await refresh();
    });
  }
  Object.keys(tabs).forEach((key,i)=>{
    const b = document.createElement("button");
    b.textContent = labels[i];
    b.dataset.tab = key;
    b.onclick = ()=>{tab=key; if(ctx) ready(); void refresh();};
    get("nav").append(b);
  });
  ai.onclick = ()=>generate(false);
  force.onclick = ()=>generate(true);
  function deepAnalysis() {
    const question = agentQ.value.trim();
    if (!question || task || stopping) return;
    if (!host.agent) return progress("当前版本不支持深度分析。");
    run(async signal=>{
      await begin(signal);
      agentView.hidden = false;
      agentView.replaceChildren(el("p","wp-agent-status","深度分析 · 查询与分析中，可随时结束分析…"));
      progress("深度分析 · 运行中…");
      const result = await host.agent({instruction:question,approved:true,bounds},signal);
      signal.throwIfAborted();
      const answer = result.answer;
      const dismiss = el("button","wp-agent-close","关闭结果");
      dismiss.type = "button";
      dismiss.onclick = ()=>{ agentView.hidden = true; agentQ.value = ""; };
      agentView.replaceChildren(el("p","wp-agent-answer",
        answer && typeof answer.summary === "string" ? answer.summary :
        JSON.stringify(answer ?? result, null, 1)), dismiss);
      progress("深度分析完成 · "+result.rounds+" 轮查询");
    });
  }
  agent.onclick = deepAnalysis;
  agentQ.addEventListener("keydown", event=>{ if (event.key==="Enter") { event.preventDefault(); deepAnalysis(); } });
  function generateSummaries() {
    if (task || stopping || !ctx?.messages.length) return;
    if (!host.model) return progress("成员摘要需要 API 模型。请先在原模型菜单中选择 API 模型。");
    if (!confirm("授权将"+range+"的成员统计与发言样本分批发送至 "+host.model+" 以生成成员摘要？已分析的成员将复用缓存。")) return;
    run(async signal=>{
      await begin(signal);
      await attachLabels(ctx, cache, progress, signal);
      const prior = records["member_summaries"]?.value;
      let record;
      const result = await summaries.analyze({...ctx,signal,prior,style:"",progress,
        async ask(key,instruction,data){
          requireRunning(host,signal);
          const body = {key,instruction,data,bounds,version:versions.member_summaries,approved:true};
          if (host.lightSourceId && lightKeys.has(key)) body.tier = "light";
          const part = await host.ask(body,signal);
          signal.throwIfAborted();
          return part;
        },
        async checkpoint(value,partial=true){
          record = {value,partial,token:ctx.token,size:ctx.messages.length,last:ctx.messages.at(-1).id};
          await cache({action:"save",feature:"member_summaries",value:record});
          records["member_summaries"] = record;
          signal.throwIfAborted();
        }});
      record = {value:result,partial:false,token:ctx.token,size:ctx.messages.length,last:ctx.messages.at(-1).id};
      records["member_summaries"] = record;
      await cache({action:"save",feature:"member_summaries",value:record});
      signal.throwIfAborted();
      const names = new Map(ctx.members.map(m=>[m.id,m.name]));
      const list = el("div","wp-summaries-list");
      for (const s of result.summaries) {
        list.append(el("p","wp-summaries-item",(names.get(s.id)||s.id)+"："+s.content));
      }
      const dismiss = el("button","wp-agent-close","关闭");
      dismiss.type = "button";
      dismiss.onclick = ()=>{ agentView.hidden = true; };
      agentView.hidden = false;
      agentView.replaceChildren(list, dismiss);
      progress("成员摘要完成 · "+result.summaries.length+" 位成员"+(host.lightSourceId?"（轻量模型）":""));
    });
  }
  sum.onclick = generateSummaries;
  stop.onclick = async ()=>{
    if (stopping) return;
    stopping = true;
    progress("正在停止…");
    controls();
    task?.abort();
    try {
      await starting;
      if (await host.stop?.()===false) throw Error("未停止");
      owned = false;
      progress("已停止 · 已完成的批次可继续使用。");
    } catch { progress("停止失败，请检查群画像任务状态。"); }
    finally { stopping = false; controls(); }
  };
  style.onchange = refresh;
  get("[data-load]").onclick = ()=>load(true);
  start.onchange = end.onchange = ()=>{automaticEnd = false; load();};
  get("[data-x]").onclick = ()=>dialog.close();
  const check = setInterval(()=>{ if (!host.valid()) dialog.close(); },500);
  dialog.onclose = async ()=>{
    clearInterval(check);
    task?.abort();
    view?.abort();
    dialog.remove();
    try {
      await starting;
      if (owned && !stopping) await host.stop?.();
    } catch { /* The surrounding task controller displays stop failures. */ }
  };
  document.body.append(dialog);
  dialog.showModal();
  load(false,true);
}
