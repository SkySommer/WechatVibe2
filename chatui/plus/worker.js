import {compute} from "./network.js";
import {mentionNames} from "./mentions.js";

export function prepare(rows, roster, prior) {
  const members = new Map([...(prior?.members || []), ...roster].map(m => [m.id,{...m}]));
  const messages = [];
  const seen = new Set(prior?.messages.map(m=>m.id));
  for (const row of rows) {
    if (seen.has(String(row.id))) continue;
    seen.add(String(row.id));
    const user = row.senderId || "unknown";
    if (!members.has(user)) members.set(user, {id:user, name:row.senderName || "未知成员", avatar:row.senderAvatar});
    const member = members.get(user);
    member.avatar ||= row.senderAvatar;
    messages.push({id:String(row.id), user, text:row.text || "", time:row.time,
      type:row.type, intent:row.intent, emotion:row.emotion, reply:row.replyToUser, cursor:row.historyCursor,
      mentions:[]});
  }
  const names = new Map();
  for (const {id,name,aliasNames} of members.values()) {
    // Manual aliases (群@昵称 / 聊天显示名) resolve to the same member id;
    // collisions stay unresolved instead of merging distinct members.
    for (const alias of [name, ...(Array.isArray(aliasNames) ? aliasNames : [])]) {
      if (alias) names.set(alias,names.has(alias) ? null : id);
    }
  }
  messages.sort((a,b)=>a.time-b.time);
  const addressed = new Map(prior?.addressed);
  if (prior && ((messages.length && messages[0].time < prior.messages.at(-1).time) ||
      [...addressed].some(([name,id]) => (names.get(name) || null)!==id))) {
    // Re-evaluate ambiguous names or late messages locally from the saved evidence.
    messages.unshift(...prior.messages.map(m=>({...m,mentions:[]})));
    addressed.clear();
    prior = null;
  }
  const active = new Set(prior?.members.map(m=>m.id));
  for (const m of messages) {
    active.add(m.user);
    if (m.reply) {
      if (!members.has(m.reply)) members.set(m.reply,{id:m.reply,name:"被引用成员"});
      active.add(m.reply);
    }
    // WeChat inserts a special space after an addressed display name; parsing
    // shares the bridge-side mention_text rules (mentions.js).
    for (const name of mentionNames(m.text)) {
      const id = names.get(name);
      addressed.set(name,id || null);
      if (id && id !== m.user && !m.mentions.includes(id)) {
        m.mentions.push(id);
        active.add(id);
      }
    }
  }
  messages.sort((a,b)=>a.time-b.time);
  const people = [...active].map(id=>members.get(id));
  return {messages:prior ? prior.messages.concat(messages) : messages,
    addressed:[...addressed],members:people,network:compute(messages,people,prior),
    token:prior?.token};
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  const pages = [];
  self.onmessage = ({data}) => {
    if (data.page) pages.push(data.page);
    else self.postMessage(prepare(pages.reverse().flat(),data.roster,data.previous));
  };
}
