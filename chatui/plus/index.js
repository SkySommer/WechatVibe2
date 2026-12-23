import * as network from "./network.js";
import * as roles from "./roles.js";
import * as topics from "./topics.js";
import * as fun from "./fun.js";

const tabs = {network,roles,topics,fun};
const labels = ["关系网络","群内角色","话题热点","趣味分析"];
const day = date => new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,10);

export function openPlus(host) {
  if (document.querySelector(".wv-plus")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "wv-plus";
  dialog.innerHTML = `<header><strong></strong><nav></nav><button data-x aria-label="关闭">×</button></header>
    <section class="wp-tools">
      <input type="date" aria-label="开始日期"> 至 <input type="date" aria-label="结束日期">
      <button data-load>更新范围</button>
      <select aria-label="总结风格" hidden><option>幽默锐评版</option><option>客观分析版</option><option>温情回忆版</option></select>
      <button class="wp-ai">本页 AI 分析</button><button data-force>重新分析</button>
      <button data-stop hidden>取消</button>
    </section>
    <div role="status"></div><div class="wp-body"></div>`;
  const get = s => dialog.querySelector(s);
  const [start,end] = dialog.querySelectorAll("input");
  const style = get("select"), body = get(".wp-body"), ai = get(".wp-ai");
  const force = get("[data-force]"), stop = get("[data-stop]");
  const today = new Date(), first = new Date();
  first.setDate(today.getDate()-29);
  start.value = day(first);
  end.value = day(today);
  get("strong").textContent = host.name;
  let tab = "network", ctx, task, range, view;
  const failedBatch = new Map();
  const progress = text => get('[role=status]').textContent = text;
  const ready = () => progress(range+" · "+ctx.messages.length+" 条消息 · "+ctx.members.length+" 位成员"+(ctx.messages.length ? "" : " · 该时段暂无记录"));
  function controls() {
    for (const el of dialog.querySelectorAll("input,select,nav button,[data-load]")) el.disabled = !!task;
    ai.disabled = force.disabled = !!task || !ctx?.messages.length;
    stop.hidden = !task;
  }
  async function run(fn) {
    if (task) return;
    task = new AbortController();
    controls();
    try { await fn(task.signal); }
    catch (e) {
      progress(task.signal.aborted ? "已取消。已发出的请求可能仍会完成。" :
        "分析失败，请检查会话、模型或输出格式后重试。"+(e.status ? "（"+e.status+"）" : ""));
      if (ctx && !task.signal.aborted) {
        ai.textContent = "重试 AI 分析";
        if (!e.status) progress("输出格式异常或样本不足，请检查内容后重试。");
      }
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
    const signal = view.signal;
    try {
      await tabs[tab].render(root,{...ctx,signal,style:style.value});
    } catch (error) {
      if (!signal.aborted) progress("页面生成失败，请更新范围后重试。");
    }
  }
  function load() {
    if (!start.value || !end.value || end.value < start.value) return progress("请选择有效的日期范围");
    run(async signal => {
      ctx = null;
      failedBatch.clear();
      await refresh();
      const min = +new Date(start.value+"T00:00:00"), max = +new Date(end.value+"T23:59:59.999");
      const worker = new Worker(new URL("./worker.js",import.meta.url),{type:"module"});
      const prepared = new Promise((resolve,reject)=>{
        worker.onmessage = e=>resolve(e.data);
        worker.onerror = reject;
        signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
      });
      // Attach an error handler before paging, including on early HTTP failures.
      prepared.catch(()=>{});
      try {
        let before, count = 0;
        do {
          signal.throwIfAborted();
          progress("本机读取中 · 已选 "+count+" 条");
          const page = await host.page(before,signal);
          const selected = page.messages.filter(m=>m.time>=min && m.time<=max);
          for (const row of selected) row.emotion = page.results?.[row.id]?.emotion;
          count += selected.length;
          worker.postMessage({page:selected});
          if (!page.hasMoreBefore || page.messages.some(m=>m.time && m.time<min)) break;
          if (!page.nextCursor || page.nextCursor===before) throw Error();
          before = page.nextCursor;
        } while (true);
        progress("计算互动网络…");
        worker.postMessage({roster:host.roster});
        const result = await prepared;
        signal.throwIfAborted();
        const cursors = new Map(result.messages.map(m=>[m.id,m.cursor]));
        ctx = {...result,ai:{},refresh,progress,locate(id) {
          if (cursors.has(id)) { dialog.close(); host.locate(cursors.get(id),id); }
        }};
        range = start.value+" 至 "+end.value;
        ready();
        await refresh();
      } finally { worker.terminate(); }
    });
  }
  function generate(reset) {
    if (range !== start.value+" 至 "+end.value) return progress("日期已改变，请先更新范围。");
    if (tab==="fun" && (ctx.messages.length<5 || new Set(ctx.messages.map(m=>m.user)).size<2))
      return progress("至少需要两人、五条消息才能生成群聊众生相。");
    if (!host.model) return progress("本地统计可用。生成内容请先在原模型菜单中选择 API 模型。");
    if (!confirm("授权将"+range+"的本页分析素材（可能含聊天原文、昵称、画像和互动统计）分批发送至 "+host.model+"？"+(reset?"本次将跳过已有缓存。":"相同批次将优先复用缓存。"))) return;
    run(async signal=>{
      const job = tab === "fun" ? style.value : tab;
      let batch = 0;
      async function ask(key,instruction,data) {
        signal.throwIfAborted();
        const detail = get("[role=status]");
        if (!detail.textContent.includes("/")) progress("正在分析 · 第 "+(batch+1)+" 批");
        batch++;
        const result = await host.ask({key,instruction,data,approved:true,force:reset || failedBatch.get(job) === batch},signal);
        signal.throwIfAborted();
        return result;
      }
      let value;
      try {
        value = await tabs[tab].analyze({...ctx,signal,ask,style:style.value});
        failedBatch.delete(job);
      } catch (error) {
        if (!signal.aborted) failedBatch.set(job,batch);
        throw error;
      }
      signal.throwIfAborted();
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
  stop.onclick = ()=>task?.abort();
  style.onchange = refresh;
  get("[data-load]").onclick = load;
  get("[data-x]").onclick = ()=>dialog.close();
  const check = setInterval(()=>{ if (!host.valid()) dialog.close(); },500);
  dialog.onclose = ()=>{ clearInterval(check); task?.abort(); view?.abort(); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  load();
}
