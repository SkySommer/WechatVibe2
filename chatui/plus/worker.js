import {compute} from "./network.js";

export function prepare(rows, roster) {
  const members = new Map(roster.map(m => [m.id,m]));
  const messages = [];
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const user = row.senderId || "unknown";
    if (!members.has(user)) members.set(user, {id:user, name:row.senderName || "未知成员", avatar:row.senderAvatar});
    const member = members.get(user);
    member.avatar ||= row.senderAvatar;
    messages.push({id:String(row.id), user, text:row.text || "", time:row.time,
      type:row.type, emotion:row.emotion, reply:row.replyToUser, cursor:row.historyCursor, mentions:[]});
  }
  const names = new Map();
  for (const {id,name} of members.values()) {
    if (name) names.set(name,names.has(name) ? null : id);
  }
  const active = new Set();
  for (const m of messages) {
    active.add(m.user);
    if (m.reply) {
      if (!members.has(m.reply)) members.set(m.reply,{id:m.reply,name:"被引用成员"});
      active.add(m.reply);
    }
    // WeChat inserts a special space after an addressed display name.
    for (const match of m.text.matchAll(/@([^@\n\u2005\u2006]{1,80})(?=[\u2005\u2006])/gu)) {
      const id = names.get(match[1]);
      if (id && id !== m.user && !m.mentions.includes(id)) {
        m.mentions.push(id);
        active.add(id);
      }
    }
  }
  messages.sort((a,b)=>a.time-b.time);
  const people = [...active].map(id=>members.get(id));
  return {messages,members:people,network:compute(messages,people)};
}

if (typeof self !== "undefined") {
  const pages = [];
  self.onmessage = ({data}) => {
    if (data.page) pages.push(data.page);
    else self.postMessage(prepare(pages.reverse().flat(),data.roster));
  };
}
