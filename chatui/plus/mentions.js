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

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Analysis text with BOTH mention shapes removed: the WeChat pattern
// ("@name" + special space, no roster needed) and — only when the name is a
// KNOWN member name or alias — bare "@name" typed without the special space.
// Word boundaries keep emails like x@god.com untouched.
export function stripKnownMentions(text, knownNames) {
  let result = stripMentions(text);
  if (!knownNames?.length || typeof result !== "string" || !result.includes("@")) return result;
  for (const name of [...knownNames].sort((a, b) => b.length - a.length)) {
    const escaped = escapeRegExp(name);
    result = result.replace(
      new RegExp("(^|[^A-Za-z0-9._%+-])@" + escaped + "(?=$|[^A-Za-z0-9])", "gu"),
      "$1");
  }
  return result.trim();
}

// Names matched by the same bare-@ rule stripKnownMentions uses (longest
// first) — callers resolve them to member ids for the interaction graph.
export function knownMentionNames(text, knownNames) {
  if (!knownNames?.length || typeof text !== "string" || !text.includes("@")) return [];
  const found = [];
  for (const name of [...knownNames].sort((a, b) => b.length - a.length)) {
    const re = new RegExp("(^|[^A-Za-z0-9._%+-])@" + escapeRegExp(name) + "(?=$|[^A-Za-z0-9])", "u");
    if (re.test(text)) found.push(name);
  }
  return found;
}

// Preferred analysis text for a stats message: the worker precomputes it with
// roster knowledge; raw messages (fixtures, legacy checkpoints) fall back to
// the pattern-only strip.
export function analysisTextOf(message) {
  if (message?.analysisText !== undefined) return message.analysisText;
  return stripMentions(message?.text || "");
}
