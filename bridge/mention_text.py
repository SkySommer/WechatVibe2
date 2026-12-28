"""WeChat group mention parsing.

WeChat 4.x stores group mentions only inside the message body: an
``@显示名`` token followed by U+2005 (or U+2006) — the decrypted databases
have no separate at-metadata column (verified against real snapshots:
``packed_info_data`` carries generic flags and ``source``/``origin_source``
carry no address list). The body pattern is therefore the authoritative
source. Parsed mentions stay separate from the analysis text so word
frequency, topic keywords, quote samples and labeling inputs never count
addressed names as chat content, while the interaction graph keeps them.
"""

import re

MENTION_TOKEN_RE = re.compile(r"@([^@\u2005\u2006\n]{1,80}?)[\u2005\u2006]")
IDENTIFIER_PREFIX_RE = re.compile(r"^(?:wxid_[\w-]+|[\w-]+@chatroom)\s*:\s*")
# 拍一拍 notices reach the database as plain text ("A"拍了拍"B"的…) or as
# appmsg XML whose <title> carries that sentence. They are group system
# notices, never chat content — the quoted-name anchor is required so a real
# sentence like 我拍了拍狗 stays chat.
PAT_NOTICE_RE = re.compile(r'^["“”\'「『【\[][^\n]{1,64}?["”\'」』】\]]拍了拍')
PAT_QUOTED_ANYWHERE_RE = re.compile(r'拍了拍\s*["“][^"”\n]{1,64}["”]')


def mention_spans(text):
    """``[(start, end, name), ...]`` for every addressed token, in order."""
    if not isinstance(text, str) or "@" not in text:
        return []
    return [(match.start(), match.end(), match.group(1))
            for match in MENTION_TOKEN_RE.finditer(text)]


def mention_names(text):
    """Deduplicated addressed names, first occurrence first."""
    seen, names = set(), []
    for _start, _end, name in mention_spans(text):
        if name not in seen:
            seen.add(name)
            names.append(name)
    return names


def strip_leading_identifier(text):
    """Drop a leading ``wxid_…:`` / ``…@chatroom:`` sender prefix.

    Only the machine-identifier convention counts as a confirmed sender
    marker; arbitrary mid-text identifiers are real content and stay.
    """
    if isinstance(text, str):
        text = IDENTIFIER_PREFIX_RE.sub("", text.strip(), count=1)
    return text


def strip_mentions(text):
    """Analysis text: addressed tokens removed, real chat content preserved.

    Emails, plain @-signs and identifiers inside regular text are untouched —
    only the full ``@name<space-marker>`` pattern is a mention.
    """
    if not isinstance(text, str) or "@" not in text:
        return text
    spans = mention_spans(text)
    if not spans:
        return text
    pieces, cursor = [], 0
    for start, end, _name in spans:
        pieces.append(text[cursor:start])
        cursor = end
    pieces.append(text[cursor:])
    return "".join(pieces).strip()
