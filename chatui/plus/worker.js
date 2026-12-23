import {compute} from "./network.js";

// Pages may overlap the cached upper boundary. Only unseen rows contribute.
// Old JSON snapshots remain immutable, so a cancelled update can be retried.
export function prepare(rows, roster = [], previous = null) {
  const old = previous?.messages || [];
  const seen = new Set(old.map(m => m.id));
  const members = new Map(roster.map(m => [m.id,{...m}]));
  const senders = new Set(previous?.network?.nodes.filter(n => n.posts).map(n => n.id));
  for (const m of previous?.members || []) {
    if (!senders.has(m.id)) continue;
    members.set(m.id,{...m,...members.get(m.id)});
  }
  const delta = [];
  for (const row of rows) {
    const id = String(row.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const user = row.senderId || "unknown";
    if (!members.has(user)) members.set(user, {id:user, name:row.senderName || "未知成员"});
    const member = members.get(user);
    if (row.senderAvatar) member.avatar ||= row.senderAvatar;
    if (row.profile) member.profile ||= row.profile;
    const message = {id, user, text:row.text || "", time:row.time, mentions:[]};
    for (const key of ["type","emotion","intent"]) {
      if (row[key] !== undefined) message[key] = row[key];
    }
    if (row.replyToUser) message.reply = row.replyToUser;
    if (row.historyCursor != null) message.cursor = row.historyCursor;
    delta.push(message);
  }
  delta.sort((a,b)=>a.time-b.time);
  const names = new Map();
  for (const {id,name} of members.values()) {
    if (name) names.set(name,names.has(name) ? null : id);
  }
  // A newly ambiguous, renamed or previously unknown @name can change old
  // edges. Only replay if a name actually used in the history now differs.
  const inOrder = !old.length || !delta.length || delta[0].time >= old.at(-1).time;
  const append = inOrder && previous?.network?.discussion &&
    previous.mentionNames?.every(([name,id]) => (names.get(name) ?? null) === id);
  const mentionNames = new Map(append ? previous.mentionNames : []);
  const active = new Set(append ? previous.members.map(m => m.id) : []);
  const messages = append ? old.concat(delta) : old.map(m=>({...m,mentions:[]})).concat(delta);
  if (!inOrder) messages.sort((a,b)=>a.time-b.time);
  for (const m of append ? delta : messages) {
    active.add(m.user);
    if (m.reply) active.add(m.reply);
    // WeChat inserts a special space after an addressed display name.
    for (const match of m.text.matchAll(/@([^@\n\u2005\u2006]{1,80})(?=[\u2005\u2006])/gu)) {
      const id = names.get(match[1]);
      mentionNames.set(match[1],id ?? null);
      if (id && id !== m.user && !m.mentions.includes(id)) {
        m.mentions.push(id);
        active.add(id);
      }
    }
  }
  const people = [...active].map(id=>members.get(id) || {id,name:"被引用成员"});
  const network = append ? compute(delta,people,previous) : compute(messages,people);
  return {messages,members:people,network,mentionNames:[...mentionNames]};
}

if (typeof self !== "undefined") {
  const pages = [];
  self.onmessage = ({data}) => {
    if (data.page) pages.push(data.page);
    else self.postMessage(prepare(pages.reverse().flat(),data.roster,data.previous));
  };
}
