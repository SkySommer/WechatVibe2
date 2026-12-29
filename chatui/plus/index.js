import * as network from "./network.js";
import {el} from "./roles.js";
import * as roles from "./roles.js";
import * as topics from "./topics.js";
import * as fun from "./fun.js";
import * as annual from "./annual.js";
import * as summaries from "./summaries.js";
import {buildReport, reportHtml} from "./report.js";
import {preservedCacheVersions} from "./report-member-refs.js";
import {joinAlias, pendingMentionCounts, pendingMentionFirstSeen, splitAlias} from "./mentions.js";

import {collect,compatible,requireRunning,attachLabels} from "./resume.js";

const tabs = {network,roles,topics,fun,annual};
const versions = Object.fromEntries(Object.entries(tabs).map(([name,mod]) =>
  [name, preservedCacheVersions[name] || (mod.revision || "") + "/" + mod.analyze.toString()]));
versions.member_summaries = summaries.revision + "/" + summaries.analyze.toString();
const labels = ["关系网络","群内角色","话题热点","趣味分析","年度总结"];
// High-volume batches may run on the configured light model; its checkpoints and
// cache identity follow the light source, so heavy-model switches keep them.
const lightKeys = new Set(["topics-v1","member_summaries","annual-month-v1"]);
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
      <button class="wp-alias">成员昵称</button>
      <button class="wp-bg">群聊背景</button>
      <button class="wp-export">导出 PDF</button>
      <input class="wp-agent-q" type="text" maxlength="500" placeholder="深度分析：例如「这个群谁最有影响力？」" autocomplete="off" spellcheck="false">
      <button class="wp-agent">深度分析</button>
    </section>
    <div class="wp-meta" role="note"></div>
    <div role="status"></div>
    <div class="wp-agent-view" hidden></div><div class="wp-alias-view" hidden></div><div class="wp-bg-view" hidden></div><div class="wp-body"></div>`;
  const get = s => dialog.querySelector(s);
  const [start,end] = dialog.querySelectorAll("input");
  const style = get("select"), body = get(".wp-body"), ai = get(".wp-ai");
  const agentQ = get(".wp-agent-q"), agent = get(".wp-agent"), agentView = get(".wp-agent-view");
  const force = get("[data-force]"), stop = get("[data-stop]");
  const sum = get(".wp-summaries"), aliasBtn = get(".wp-alias"), aliasView = get(".wp-alias-view");
  const today = new Date(), first = new Date();
  first.setDate(today.getDate()-29);
  start.value = day(first);
  end.value = day(today);
  get("strong").textContent = host.name;
  let tab = "network", ctx, task, range, view;
  // Manual member alias mapping (id -> {atName, chatName, reportName}). Report
  // names override display in the four views; at/chat names feed @-matching
  // and accept multiple historical names separated by 、 or commas.
  let aliasMap = { ...(host.aliases || {}) };
  const aliasNames = id => [
    ...splitAlias(aliasMap[id]?.atName), ...splitAlias(aliasMap[id]?.chatName)];
  const failedBatch = new Map();
  const progress = text => get('[role=status]').textContent = text;
  let bounds, records = {}, stopping = false, automaticEnd = true;
  let starting, owned = false;
  const slot = () => tab==="fun" ? style.value : tab;
  const ready = () => progress("分析完成 · "+range+" · "+ctx.messages.length+" 条消息 · "+ctx.members.length+" 位成员"+
    (ctx.messages.length ? (records[slot()]?.partial ? " · 本页有未完成批次，可继续分析" : "") : " · 该时段暂无记录"));
  function controls() {
    // Task state only governs the analysis tools; the alias manager keeps its
    // own inputs editable while batches run.
    for (const control of dialog.querySelectorAll("nav button,[data-load]")) control.disabled = !!task || stopping;
    for (const control of get(".wp-tools").querySelectorAll("input,select")) control.disabled = !!task || stopping;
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
    const label = {network:"关系",roles:"角色",topics:"话题",fun:"趣味",annual:"年度"};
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
      if (name==="topics" || name==="roles" || name==="annual" ||
          (name==="network" && record.size===stats.messages.length)) ai[name] = record.value;
    }
    const members = stats.members.map(m=>({...m,profile:saved.profiles?.[m.id] || m.profile,
      baseName:m.name,name:aliasMap[m.id]?.reportName || m.name}));
    ctx = {...stats,members,ai,refresh,progress,groupProfile:saved.profiles?.[host.groupId],
      yearLabel:start.value.slice(0,4)+"年度",
      setRange(startDate,endDate) { start.value = startDate; end.value = endDate; load(false); },
      historyRange: host.historyRange,
      locate(id) {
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
          worker.postMessage({roster:host.roster.map(({id,name,avatar})=>({id,name,avatar,
            aliasNames:aliasNames(id)})),previous});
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
    const complete = prior && !prior.partial && prior.size===ctx.messages.length;
    const scoresOnly = !reset && tab==="annual" && complete && annual.needsScoreSupplement(ctx,prior.value);
    if (!reset && complete && !scoresOnly) return progress("已加载缓存，无需重复分析。");
    if (!host.model) return progress("本地统计可用。生成内容请先在原模型菜单中选择 API 模型。");
    if (!confirm(scoresOnly ?
      "授权将"+range+"的已有年度候选事件素材发送至 "+host.model+"，仅补充缺失的候选人与全体成员六维评分？复用已有评分，保留原年度总结和总冠军。" :
      "授权将"+range+"的本页分析素材（可能含聊天原文、昵称、画像和互动统计）分批发送至 "+host.model+"？"+(reset?"本次将跳过已有缓存。":"相同批次将优先复用缓存。"))) return;
    run(async signal=>{
      const job = tab === "fun" ? style.value : tab;
      await begin(signal);
      if (!scoresOnly) await attachLabels(ctx, cache, progress, signal);
      async function checkpoint(value,partial=true) {
        const record = {value,partial,token:ctx.token,size:ctx.messages.length,last:ctx.messages.at(-1).id};
        await cache({action:"save",feature:tab,style:style.value,value:record});
        records[job] = record;
        if(tab==="annual"&&!partial)ctx.ai.annual=value;
        signal.throwIfAborted();
      }
      let batch = 0;
      async function ask(key,instruction,data,options={}) {
        requireRunning(host,signal);
        const detail = get("[role=status]");
        if (!detail.textContent.includes("/")) progress("正在分析 · 第 "+(batch+1)+" 批");
        batch++;
        const body = {key,instruction,data,bounds,version:versions[tab],approved:true,force:reset || options.force===true || failedBatch.get(job) === batch};
        if (host.lightSourceId && lightKeys.has(key)) body.tier = "light";
        const result = await host.ask(body,signal);
        signal.throwIfAborted();
        return result;
      }
      let value;
      try {
        const analysis = scoresOnly ? annual.refreshAnnualScores : tabs[tab].analyze;
        value = await analysis({...ctx,signal,ask,checkpoint,prior:reset ? undefined : prior?.value,style:style.value});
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
  const aliasFields = [["atName","群@昵称"],["chatName","聊天显示名"],["reportName","报告显示名"]];
  // Partial draft: only fields the user actually touched are recorded, so a
  // save never clears the untouched fields back on the server (empty string
  // means "restore default" and is sent only via 恢复默认 or explicit edits).
  const aliasDraft = new Map();
  const setAliasDraft = (id, key, value) => {
    const current = aliasDraft.get(id) || {};
    current[key] = value;
    aliasDraft.set(id, current);
  };
  function aliasMembers() {
    return ctx?.members?.length ? ctx.members : (host.roster || []).map(m=>({...m}));
  }
  function aliasRow(member) {
    const saved = aliasMap[member.id] || {};
    const configured = !!(saved.atName || saved.chatName || saved.reportName);
    const draft = aliasDraft.get(member.id) || {};
    const row = el("div","wp-alias-row"+(configured || draft.atName || draft.chatName || draft.reportName ? " configured" : ""));
    row.dataset.id = member.id;
    row.append(el("span","wp-alias-name",(member.name || member.id)));
    for (const [key,label] of aliasFields) {
      const field = el("label","wp-alias-field",label);
      if (key !== "reportName") field.title = "可填多个历史名称，用 、 ， , ; ; 或换行分隔";
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 200;
      input.value = draft[key] !== undefined ? draft[key] : (saved[key] || "");
      input.placeholder = key === "reportName" ? "默认：" + (member.name || member.id) :
        "默认：未设置（可多个，用、分隔）";
      input.oninput = () => setAliasDraft(member.id, key, input.value.trim());
      field.append(input);
      row.append(field);
    }
    const reset = el("button","wp-alias-reset","恢复默认");
    reset.type = "button";
    reset.title = "清空该成员的三项自定义名称";
    reset.onclick = () => {
      for (const input of row.querySelectorAll("input")) input.value = "";
      setAliasDraft(member.id, "atName", "");
      setAliasDraft(member.id, "chatName", "");
      setAliasDraft(member.id, "reportName", "");
      row.classList.remove("configured");
    };
    row.append(reset);
    return row;
  }
  function openAliasManager() {
    aliasDraft.clear();
    const search = el("input","wp-alias-search");
    search.type = "search";
    search.placeholder = "搜索成员（显示名、昵称、ID）";
    const rows = el("div","wp-alias-rows");
    const pending = el("div","wp-alias-pending");
    const render = () => {
      const query = search.value.trim().toLowerCase();
      const members = aliasMembers().filter(m => !query ||
        (m.name || "").toLowerCase().includes(query) ||
        String(m.id).toLowerCase().includes(query) ||
        aliasNames(m.id).some(n => n.toLowerCase().includes(query)));
      rows.replaceChildren(...members.map(aliasRow));
      renderPending();
    };
    // 历史昵称：分析窗口里没能匹配到成员的 @ 提及。指派后并入该成员的
    // 群@昵称别名，下次分析时历史互动边即恢复。
    const assignPending = (name, memberId) => {
      const base = aliasDraft.get(memberId)?.atName !== undefined ?
        splitAlias(aliasDraft.get(memberId).atName) : splitAlias(aliasMap[memberId]?.atName);
      if (base.includes(name)) return false;
      setAliasDraft(memberId, "atName", joinAlias([...base, name]));
      return true;
    };
    const renderPending = () => {
      const unresolved = new Set((ctx?.addressed || []).filter(([,id])=>!id).map(([name])=>name));
      if (!unresolved.size) { pending.replaceChildren(); return; }
      const counts = pendingMentionCounts(ctx?.messages || [], unresolved);
      const firsts = pendingMentionFirstSeen(ctx?.messages || [], unresolved);
      const known = new Set();
      for (const m of aliasMembers()) {
        if (m.name) known.add(m.name);
        for (const n of aliasNames(m.id)) known.add(n);
      }
      const items = [...unresolved].map(name => ({name, count: counts.get(name) || 0,
        first: firsts.get(name), collision: known.has(name)}))
        .filter(item => item.count > 0).sort((a,b)=>b.count-a.count);
      if (!items.length) { pending.replaceChildren(); return; }
      const members = aliasMembers();
      const block = el("div","wp-alias-pending-rows");
      for (const item of items) {
        const row = el("div","wp-alias-pending-row");
        row.append(el("span","wp-alias-pending-name",
          item.name+" ×"+item.count+(item.first ? " · 首见 "+new Date(item.first).toLocaleDateString("zh-CN") : "")));
        if (item.collision) {
          row.append(el("span","wp-alias-pending-note","同名冲突：请先修改相关成员的显示名再指派"));
        } else {
          const select = document.createElement("select");
          select.className = "wp-alias-pending-select";
          select.append(el("option","","指派给…"));
          for (const m of members) {
            const option = document.createElement("option");
            option.value = m.id;
            option.textContent = m.name || m.id;
            select.append(option);
          }
          const assign = el("button","wp-alias-pending-assign","指派为@别名");
          assign.type = "button";
          assign.onclick = () => {
            if (!select.value) return;
            if (assignPending(item.name, select.value)) {
              render();
              progress("已并入「"+(members.find(m=>m.id===select.value)?.name || select.value)+
                "」的群@昵称 · 请点击保存，保存后下次分析恢复历史@关系");
            } else {
              progress("该名字已在此成员的别名中");
            }
          };
          row.append(select, assign);
        }
        block.append(row);
      }
      pending.replaceChildren(el("p","wp-alias-head",
        "历史待确认提及（当前分析范围）：这些 @ 名字没能匹配到成员，多为成员改过的旧群昵称。指派后并入对应成员的群@昵称别名。"), block);
    };
    search.oninput = render;
    const batch = el("textarea","wp-alias-batch");
    batch.rows = 3;
    batch.placeholder = "批量设置报告显示名，每行一条：匹配名 = 报告显示名\n匹配名可为当前显示名、群@昵称、聊天显示名或成员ID";
    const applyBatch = el("button","wp-alias-apply","应用批量");
    applyBatch.type = "button";
    applyBatch.onclick = () => {
      const targets = aliasMembers();
      let applied = 0;
      for (const line of batch.value.split(/\n+/)) {
        const parts = line.split("=");
        if (parts.length < 2) continue;
        const needle = parts[0].trim().toLowerCase();
        const value = parts.slice(1).join("=").trim();
        if (!needle || !value) continue;
        const member = targets.find(m => (m.name || "").toLowerCase() === needle ||
          String(m.id).toLowerCase() === needle ||
          aliasNames(m.id).some(n => n.toLowerCase() === needle));
        if (!member) continue;
        setAliasDraft(member.id, "reportName", value);
        applied++;
      }
      render();
      progress(applied ? "批量已应用 "+applied+" 条 · 请点击保存" : "批量未匹配到成员");
    };
    const save = el("button","wp-alias-save","保存映射");
    save.type = "button";
    save.onclick = async () => {
      if (!host.saveAliases) return progress("当前版本不支持昵称映射保存。");
      const entries = [...aliasDraft].map(([id,fields])=>({id,...fields}));
      if (!entries.length) return progress("没有修改需要保存。");
      try {
        aliasMap = await host.saveAliases(entries);
        aliasDraft.clear();
        if (ctx?.members) for (const m of ctx.members) m.name = aliasMap[m.id]?.reportName || m.baseName || m.name;
        render();
        progress("昵称映射已保存 · 报告显示名即时生效，@匹配（含历史别名）用于后续分析（不触发重新分析）");
      } catch (error) {
        progress("保存失败："+(error?.message || "请稍后重试"));
      }
    };
    const exportBtn = el("button","wp-alias-export","导出 JSON");
    exportBtn.type = "button";
    exportBtn.title = "导出当前群聊的映射配置（仅本机文件，不会自动上传）";
    exportBtn.onclick = () => {
      const blob = new Blob([JSON.stringify(aliasMap,null,1)],{type:"application/json"});
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "昵称映射-" + (host.name || "群聊") + ".json";
      link.click();
      URL.revokeObjectURL(link.href);
    };
    const close = el("button","wp-agent-close","返回分析");
    close.type = "button";
    close.onclick = () => { aliasView.hidden = true; };
    const actions = el("div","wp-alias-actions");
    actions.append(applyBatch, save, exportBtn);
    aliasView.replaceChildren(
      el("p","wp-alias-head","成员昵称映射：以微信成员唯一ID为主键，三个名称统一到同一成员。群@昵称与聊天显示名用于 @识别和身份匹配（可填多个历史名称，用 、 ， , ; ; 或换行分隔），报告显示名用于四页与画像展示；留空使用默认名称。"),
      search, rows, pending,
      el("p","wp-alias-head","批量配置（可选）"), batch,
      actions, close);
    // The alias manager stays editable regardless of analysis-task state; make
    // that explicit instead of relying on controls() scoping alone.
    for (const control of aliasView.querySelectorAll("input,textarea,button,select")) control.disabled = false;
    aliasView.hidden = false;
    render();
    search.focus();
  }
  aliasBtn.onclick = openAliasManager;
  const bgBtn = get(".wp-bg"), bgView = get(".wp-bg-view");
  let background = host.background || null;
  const BG_MAX = 60000;
  function bgStatusText() {
    if (!background) return "尚未配置背景知识";
    const parts = [`已保存（${background.content.length} 字）`];
    if (background.summary) parts.push(`摘要 ${background.summary.length} 字`);
    else parts.push("摘要未生成");
    return parts.join("，");
  }
  function openBackgroundEditor() {
    const text = el("textarea","wp-bg-text");
    text.maxLength = BG_MAX;
    text.value = background?.content || "";
    text.placeholder = "粘贴或编写本群背景知识（Markdown，不超过 60000 字）。保存后自动提炼摘要注入四页分析；配置关联后也用于年度总结与唐达人评选。";
    const status = el("p","wp-bg-status",bgStatusText());
    const refreshStatus = extra => status.textContent = (extra ? extra + "，" : "") + bgStatusText();
    const file = el("input","wp-bg-file");
    file.type = "file";
    file.accept = ".md,.txt";
    file.hidden = true;
    const importing = el("button","wp-bg-import","导入 Markdown");
    importing.type = "button";
    importing.onclick = () => file.click();
    file.onchange = () => {
      const picked = file.files && file.files[0];
      file.value = "";
      if (!picked) return;
      const reader = new FileReader();
      reader.onload = () => {
        const next = String(reader.result || "");
        if (!next.trim()) { status.textContent = "文件内容为空"; return; }
        if (next.length > BG_MAX) { status.textContent = `文件 ${next.length} 字，超过 ${BG_MAX} 字上限`; return; }
        text.value = next;
        status.textContent = `已载入文件（${next.length} 字），尚未保存`;
      };
      reader.onerror = () => { status.textContent = "读取文件失败"; };
      reader.readAsText(picked,"utf-8");
    };
    const save = el("button","wp-bg-save","保存背景");
    save.type = "button";
    save.onclick = async () => {
      const content = text.value;
      if (!content.trim()) { status.textContent = "背景内容不能为空"; return; }
      save.disabled = true;
      status.textContent = "保存中…（API 模式下将同步提炼摘要）";
      try {
        const saved = await host.backgroundSave(content);
        background = saved.background;
        if (background) text.value = background.content;
        refreshStatus(saved.summaryError ? `已保存，但摘要未生成：${saved.summaryError}` :
          background?.summary ? "已保存，摘要已更新" : "已保存");
      } catch (exc) {
        refreshStatus("保存失败" + (exc?.message ? `：${exc.message}` : ""));
      } finally { save.disabled = false; }
    };
    const close = el("button","wp-agent-close","返回分析");
    close.type = "button";
    close.onclick = () => { bgView.hidden = true; };
    const actions = el("div","wp-alias-actions");
    actions.append(importing, save, close);
    bgView.replaceChildren(
      el("p","wp-bg-head","群聊背景知识：仅作用于当前群聊的分析语境（四页画像注入摘要，深度分析与年度功能注入全文），不会发送到未配置的模型服务。"),
      text, file, actions, status);
    for (const control of bgView.querySelectorAll("input,textarea,button")) control.disabled = false;
    bgView.hidden = false;
    text.focus();
  }
  bgBtn.onclick = openBackgroundEditor;
  const exportBtn = get(".wp-export");
  exportBtn.onclick = () => {
    if (!ctx?.messages.length) return progress("请先完成本时段分析，再导出 PDF。");
    run(async signal => {
      progress("正在生成 PDF 版面…（本地排版，无模型调用）");
      const payload = await buildReport({messages:ctx.messages,members:ctx.members,network:ctx.network,
        ai:ctx.ai,start:start.value,end:end.value,groupName:host.name,style:style.value,
        hasBackground:!!background,backgroundTitle:String(background?.content||"").trimStart().split(/\r?\n/,1)[0],
        roster:host.roster,reportNames:aliasMap,
        cacheComplete:{annual:!!records.annual && !records.annual.partial && records.annual.size===ctx.messages.length,
          fun:!!records[style.value] && !records[style.value].partial && records[style.value].size===ctx.messages.length},
        progress:ctx.progress});
      if (!window.desktopHost?.exportPlusPdf) return progress("PDF 导出仅在桌面客户端可用。");
      const result = await window.desktopHost.exportPlusPdf({html:reportHtml(payload),
        fileName:payload.fileName,avatarSources:payload.avatarSources});
      progress(result?.saved ? "PDF 已导出（"+(result.pages||"?")+" 页）："+result.path : "已取消导出。");
    });
  };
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
