// Page order is newest to oldest. Within a page records are chronological.
// Per-source labels (emotion/intent) are attached at generation time and never
// enter the shared page checkpoints.
export const single = value => typeof value === "string" ? value : value?.[0]?.label;

export function compatible(record, stats) {
  return !!record && record.token === stats.token && record.size <= stats.messages.length &&
    record.last === stats.messages[record.size-1]?.id;
}

export function requireRunning(host,signal) {
  signal.throwIfAborted();
  if (host.requested && !host.requested()) throw new DOMException("已停止","AbortError");
}

// Shared checkpoints stay label-free; the current model's labels attach here,
// just before batches are built, so switching models re-reads only labels.
export async function attachLabels(ctx, cache, progress, signal) {
  if (ctx.labeled) return;
  const ids = [...new Set(ctx.messages.map(m=>m.id))];
  const found = {};
  for (let i=0;i<ids.length;i+=200) {
    signal.throwIfAborted();
    progress?.("正在分析 · 读取消息标签 "+Math.min(i+200,ids.length)+" / "+ids.length);
    const part = await cache({action:"labels",ids:ids.slice(i,i+200)},signal);
    Object.assign(found, part?.labels || {});
  }
  for (const m of ctx.messages) {
    const info = found[m.id];
    m.emotion = single(info?.emotion);
    m.intent = single(info?.intent) || single(info?.intentBroad);
  }
  ctx.labeled = true;
}

export async function collect(host, saved, bounds, cache, progress, signal) {
  const [min,max] = bounds;
  const stats = saved.stats;
  const base = stats ? stats.token + ":" + stats.messages.length : "empty";
  const pending = saved.pending?.base === base ? saved.pending : {};
  const pages = pending.pages || [];
  const anchor = stats?.messages.at(-1);
  let count = pages.reduce((sum,p)=>sum+p.length,0);
  let before = pending.before, matched = !!pending.matched;
  while (!pending.done) {
    requireRunning(host,signal);
    progress("正在分析 · 已读取 "+count+" 条");
    const page = await host.page(before,signal);
    requireRunning(host,signal);
    let rows = page.messages.filter(m=>m.time>=min && m.time<=max);
    const index = anchor ? rows.findIndex(m=>String(m.id)===anchor.id) : -1;
    if (index >= 0) {
      // Verify the complete overlap before accepting the old high-water mark.
      const prefix = stats.messages.slice(-index-1);
      matched = rows.slice(0,index+1).every((m,i)=>{
        const prior = prefix[i];
        return prior && prior.id===String(m.id) && prior.time===m.time &&
          prior.user===(m.senderId || "unknown") && prior.text===(m.text || "") &&
          (prior.reply || "")===(m.replyToUser || "") && prior.type===m.type;
      });
      if (matched) rows = rows.slice(index+1);
    }
    const done = matched || !page.hasMoreBefore || page.messages.some(m=>m.time && m.time<min);
    if (!done && (!page.nextCursor || before===page.nextCursor)) throw Error("历史游标未前进");
    if (done && !count && !rows.length && matched && !pages.length) break;
    before = page.nextCursor;
    requireRunning(host,signal);
    // Preserve each completed page before the next read. No cancellation signal
    // for this local write, so stopping cannot discard an already fetched page.
    await cache({action:"save",feature:"pending",
      value:{base,first:!pages.length,before,done,matched,pages:[rows]}});
    count += rows.length;
    pages.push(rows);
    if (done) break;
  }
  return {pages,previous:matched ? stats : null,count};
}
