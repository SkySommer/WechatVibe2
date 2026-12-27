// WeChat group mention parsing (mirror of bridge/mention_text.py).
//
// WeChat 4.x stores group mentions only inside the message body: an
// "@显示名" token followed by U+2005/U+2006. The decrypted databases have no
// separate at-metadata column, so the body pattern is authoritative. Mention
// tokens are interaction data: they never count as chat content for word
// frequency, quote samples or labeling inputs, while the interaction graph
// keeps them.

const MENTION_TOKEN = /@([^@\u2005\u2006\n]{1,80}?)[\u2005\u2006]/g;

export function parseMentionNames(text: string): string[] {
  if (typeof text !== "string" || !text.includes("@")) return [];
  const names: string[] = [];
  for (const match of text.matchAll(MENTION_TOKEN)) {
    if (!names.includes(match[1]!)) names.push(match[1]!);
  }
  return names;
}

export function stripMentionTokens(text: string): string {
  if (typeof text !== "string" || !text.includes("@")) return text;
  return text.replace(MENTION_TOKEN, "").trim();
}
