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
