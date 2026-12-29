import {compute} from "./network.js";
import {knownMentionNames, mentionNames, stripKnownMentions} from "./mentions.js";

// Normalization identity: roster names + manual aliases + algorithm version.
// When it changes (member renamed, alias added), saved stats text and its word
// frequency must rebuild, so the stats token rotates and analysis caches whose
// batch text actually changed re-run.
// v3: rows without an attributable sender (leftover system events, media with
// no sender id) no longer join member statistics.
const NORM_VERSION = 3;

// Anchored to the PASSED-IN roster (names + manual aliases) — never to the
// member set the rows loop grows — so the identity is stable across
// incremental prepares with the same roster.
function normRev(roster) {
  const parts = [String(NORM_VERSION)];
  for (const {id, name, aliasNames} of [...(roster || [])].sort((a,b)=>a.id<b.id?-1:1)) {
    parts.push(id, name || "", ...(Array.isArray(aliasNames) ? aliasNames : []));
  }
  const s = parts.join("\u0001");
  let h = 0;
  for (let i=0;i<s.length;i++) h = (h*31 + s.charCodeAt(i)) >>> 0;
  return String(h);
}

export function prepare(rows, roster, prior) {
  const revision = normRev(roster);
  const members = new Map([...(prior?.members || []), ...roster].map(m => [m.id,{...m}]));
  // 名称/别名变化后，旧统计里的正文与词频已过期：丢弃缓存全量重建。
  if (prior && prior.normRev !== revision) prior = null;
  const messages = [];
  const seen = new Set(prior?.messages.map(m=>m.id));
  for (const row of rows) {
    if (seen.has(String(row.id))) continue;
    seen.add(String(row.id));
    // Unattributable rows (empty sender id) would only manufacture a phantom
    // 未知成员; real members always carry an id from the snapshot's Name2Id.
    if (!row.senderId) continue;
    const user = row.senderId;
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
  // 手工输入的 @提及没有微信特殊空格：名字精确命中成员/别名时，
  // 同样从分析正文剥离并计入互动。
  const knownNames = [...new Set([...names.keys()])].sort((a,b)=>b.length-a.length);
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
    // 手工输入的裸 @别名（无特殊空格）同样建边——仅精确命中已知名字。
    for (const name of knownMentionNames(m.text, knownNames)) {
      const id = names.get(name);
      addressed.set(name,id || null);
      if (id && id !== m.user && !m.mentions.includes(id)) {
        m.mentions.push(id);
        active.add(id);
      }
    }
    m.analysisText = stripKnownMentions(m.text, knownNames);
  }
  messages.sort((a,b)=>a.time-b.time);
  const people = [...active].map(id=>members.get(id));
  return {messages:prior ? prior.messages.concat(messages) : messages,
    addressed:[...addressed],members:people,network:compute(messages,people,prior),
    token:prior?.token,normRev:revision};
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  const pages = [];
  self.onmessage = ({data}) => {
    if (data.page) pages.push(data.page);
    else self.postMessage(prepare(pages.reverse().flat(),data.roster,data.previous));
  };
}
