// Mirror of bridge/mention_text.py. WeChat 4.x stores group mentions only in
// the message body: "@显示名" followed by U+2005/U+2006 — the decrypted
// databases carry no separate at-metadata. Mention tokens are interaction
// data: never chat content for word frequency, keywords or quote samples.

const MENTION_NAME = /@([^@\n\u2005\u2006]{1,80}?)(?=[\u2005\u2006])/gu;
const MENTION_TOKEN = /@[^@\n\u2005\u2006]{1,80}?[\u2005\u2006]/gu;

export function mentionNames(text) {
  if (typeof text !== "string" || !text.includes("@")) return [];
  const names = [];
  for (const match of text.matchAll(MENTION_NAME)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

export function stripMentions(text) {
  if (typeof text !== "string" || !text.includes("@")) return text;
  return text.replace(MENTION_TOKEN, "").trim();
}

// Historical names: one member may have used several group nicknames over
// time, so alias fields accept multiple entries separated by these marks.
const ALIAS_SEPARATOR = /[、,，;；\n]+/;

export function splitAlias(value) {
  if (typeof value !== "string") return [];
  return [...new Set(value.split(ALIAS_SEPARATOR).map(name => name.trim()).filter(Boolean))];
}

export function joinAlias(names) {
  return [...new Set((names || []).map(name => String(name).trim()).filter(Boolean))].join("、");
}

// Unresolved "@name" tokens from the analyzed window: the candidate pool for
// historical nicknames the member used before their current one.
export function pendingMentionCounts(messages, unresolvedNames) {
  const counts = new Map();
  if (!unresolvedNames?.size) return counts;
  for (const message of messages || []) {
    for (const name of mentionNames(message.text || "")) {
      if (unresolvedNames.has(name)) counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return counts;
}

export function pendingMentionFirstSeen(messages, unresolvedNames) {
  const firstSeen = new Map();
  if (!unresolvedNames?.size) return firstSeen;
  for (const message of messages || []) {
    if (firstSeen.size === unresolvedNames.size) break;
    for (const name of mentionNames(message.text || "")) {
      if (unresolvedNames.has(name) && !firstSeen.has(name)) {
        firstSeen.set(name, message.time);
      }
    }
  }
  return firstSeen;
}
