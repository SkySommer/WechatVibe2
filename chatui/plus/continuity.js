// History pages are newest first, rows within a page oldest first.
const label = value => typeof value === "string" ? value :
  Array.isArray(value) ? value[0]?.label : undefined;

export async function readDelta(host,bounds,previous,worker,progress,signal) {
  const [min,max] = bounds;
  const anchor = previous?.messages.at(-1);
  let before, count = 0, matched = false;
  do {
    signal.throwIfAborted();
    progress("正在核对本机记录 · 已读取 "+count+" 条");
    const page = await host.page(before,signal);
    let selected = page.messages.filter(m=>m.time>=min && m.time<=max);
    if (anchor) {
      const i = selected.findIndex(m=>String(m.id)===anchor.id);
      if (i>=0) {
        // Reject a mismatching overlap instead of splicing unrelated snapshots.
        const overlap = selected.slice(0,i+1);
        const saved = previous.messages.slice(-overlap.length);
        matched = saved.length===overlap.length && overlap.every((m,j)=>
          String(m.id)===saved[j].id && (m.text||"")===saved[j].text &&
          m.time===saved[j].time && (m.senderId||"unknown")===saved[j].user &&
          (m.replyToUser||undefined)===saved[j].reply);
        if (matched) selected = selected.slice(i+1);
      }
    }
    if (selected.length) {
      const api = host.model && host.cache ?
        (await host.cache({action:"labels",ids:selected.map(m=>String(m.id))},signal)).labels || {} : null;
      for (const row of selected) {
        const result = (api || page.results)?.[row.id];
        row.emotion = label(result?.emotion);
        row.intent = label(result?.intent) || label(result?.intentBroad);
      }
      count += selected.length;
      worker.postMessage({page:selected});
    }
    if (matched || !page.hasMoreBefore || page.messages.some(m=>m.time && m.time<min)) break;
    if (!page.nextCursor || page.nextCursor===before) throw Error("历史游标未前进");
    before = page.nextCursor;
  } while (true);
  return {count,previous:matched ? previous : null};
}

// A saved semantic result is valid only for its original message prefix.
export function restore(snapshot,record,partial=false) {
  if (!record || record.lineage!==snapshot.lineage ||
      (!partial && record.size!==snapshot.messages.length) ||
      snapshot.messages[record.size-1]?.id!==record.last) return;
  return record.value;
}

export function checkpoint(snapshot,value) {
  return {lineage:snapshot.lineage,size:snapshot.messages.length,last:snapshot.messages.at(-1)?.id,value};
}

// Only carry over a verified prefix. Summaries crossing either date boundary
// cannot be attributed to the new range and must stay in the original window.
export function overlapTopics(snapshot, candidate) {
  if (!candidate?.rows?.length) return;
  const labels = Object.create(null);
  let size = 0;
  for (const old of candidate.rows) {
    const row = snapshot.messages[size];
    if (!row || ["id","time","user","text","type","reply"].some(k=>row[k]!==old[k]) ||
        JSON.stringify(row.mentions)!==JSON.stringify(old.mentions) ||
        !Object.hasOwn(candidate.topics.labels,old.id)) break;
    labels[row.id] = candidate.topics.labels[row.id];
    size++;
  }
  if (!size) return;
  const keep = list => (list || []).filter(e=>e.ids.every(id=>Object.hasOwn(labels,id)));
  return checkpoint({...snapshot,messages:snapshot.messages.slice(0,size)}, {
    labels,events:keep(candidate.topics.events),pending:keep(candidate.topics.pending)
  });
}
