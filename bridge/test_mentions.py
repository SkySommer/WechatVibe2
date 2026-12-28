"""Mention parsing, analysis-text separation and the mentions cache migration."""
from pathlib import Path
from types import SimpleNamespace
import sqlite3
import tempfile
import unittest

from batch_engine import BatchEngine
from chat_server import classify
from mention_text import mention_names, mention_spans, strip_leading_identifier, strip_mentions
from profile_signals import keyword_counts
from result_store import ResultStore
from wechat_source import WeChatSource

AT = "\u2005"
SCRATCH = Path(__file__).resolve().parents[1] / ".local" / "test-temp"


def store_at(name):
    SCRATCH.mkdir(parents=True, exist_ok=True)
    temporary = tempfile.TemporaryDirectory(prefix="mentions-", dir=SCRATCH)
    return temporary, Path(temporary.name) / name


class MentionTextTests(unittest.TestCase):
    def test_multi_mentions_parse_in_order(self):
        text = f"@张三{AT}@李四{AT}今天晚上一起打游戏吗？"
        self.assertEqual(mention_names(text), ["张三", "李四"])
        self.assertEqual([name for _s, _e, name in mention_spans(text)], ["张三", "李四"])
        self.assertEqual(strip_mentions(text), "今天晚上一起打游戏吗？")

    def test_mixed_text_and_punctuation_boundaries(self):
        text = f"晚上好@张三{AT}，出来吃饭！"
        self.assertEqual(mention_names(text), ["张三"])
        self.assertEqual(strip_mentions(text), "晚上好，出来吃饭！")

    def test_duplicate_names_deduplicate(self):
        text = f"@张三{AT}在吗@张三{AT}？"
        self.assertEqual(mention_names(text), ["张三"])
        self.assertEqual(strip_mentions(text), "在吗？")

    def test_email_plain_at_and_newline_are_not_mentions(self):
        text = "发到 test@example.com；@chatroom 不是提及。\n第二行 @王五"
        self.assertEqual(mention_names(text), [])
        self.assertEqual(strip_mentions(text), text)

    def test_only_mentions_yield_empty_analysis_text(self):
        text = f"@张三{AT}@李四{AT}"
        self.assertEqual(strip_mentions(text), "")
        self.assertEqual(mention_names(text), ["张三", "李四"])

    def test_leading_sender_identifier_only(self):
        self.assertEqual(strip_leading_identifier("wxid_abc123: 内容"), "内容")
        self.assertEqual(strip_leading_identifier("123456@chatroom:  hi"), "hi")
        self.assertEqual(strip_leading_identifier("找我 wxid_abc123 聊"), "找我 wxid_abc123 聊")
        self.assertEqual(strip_leading_identifier("邮箱 test@example.com 保留"), "邮箱 test@example.com 保留")


class MentionClassifyTests(unittest.TestCase):
    def test_text_leading_prefix_and_appmsg_title(self):
        self.assertEqual(classify("文本", f"wxid_abc: x{AT}join"), ("text", f"x{AT}join"))
        xml = "<msg><appmsg><type>6</type><title>wxid_abc: 文件说明</title></appmsg></msg>"
        self.assertEqual(classify("文件", xml), ("other", "文件说明"))
        quoted = ("<msg><appmsg><type>57</type><title>wxid_ref: 转发说明</title>"
                  "<refermsg><chatusr>b</chatusr></refermsg></appmsg></msg>")
        self.assertEqual(classify("引用", quoted), ("other", "转发说明"))

    def test_pat_notices_are_system_messages(self):
        self.assertEqual(classify("文本", "“王昊坤”拍了拍“POP”的核弹[炸弹]"), ("system", ""))
        self.assertEqual(classify("文本", '"王昊坤"拍了拍"POP"'), ("system", ""))
        # 真实聊天里的“拍了拍”句式不受影响。
        self.assertEqual(classify("文本", "我刚才拍了拍狗，好可爱"), ("text", "我刚才拍了拍狗，好可爱"))
        self.assertEqual(classify("文本", "这本书讲了拍一拍功能的历史"), ("text", "这本书讲了拍一拍功能的历史"))

    def test_appmsg_pat_notices_are_system_messages(self):
        """拍一拍以复合类型 49（appmsg）入库，句子在 <title> 里。"""
        xml = ('<msg><appmsg appid="" sdkver="0">'
               '<title>“暹”拍了拍“POP”的核弹[炸弹]</title>'
               '<type>5</type></appmsg></msg>')
        self.assertEqual(classify("文件/链接/卡片", xml), ("system", ""))
        self.assertEqual(classify("文件/链接/卡片", xml.replace("暹", "王昊坤")), ("system", ""))
        # 自拍形式（我拍了拍"X"）同为系统通知。
        self.assertEqual(classify("文件/链接/卡片", xml.replace("暹", "我")), ("system", ""))
        # 真实链接卡片标题不受影响。
        link = '<msg><appmsg><title>这篇文章讲了拍一拍功能的历史</title><type>5</type></appmsg></msg>'
        self.assertEqual(classify("文件/链接/卡片", link), ("other", "这篇文章讲了拍一拍功能的历史"))


class MentionRenderTests(unittest.TestCase):
    def test_render_row_emits_mentions_for_text_only(self):
        source = WeChatSource(factory=lambda: None, classifier=classify)
        db = SimpleNamespace(account="synthetic", _msg_type_name=lambda _: "文本")
        text_row = (1, 1, 2, 123, f"@李四{AT}开会啦", None, 3, 4)
        message = source._render_row(db, "g@chatroom", (text_row, "db", {2: "wxid_b"}), {}, "me")
        # Display text keeps the addressed tokens; the mentions field carries them.
        self.assertEqual((message["text"], message["mentions"]), (f"@李四{AT}开会啦", ["李四"]))
        image_row = (2, 3, 2, 124, "", None, 5, 6)
        other = source._render_row(db, "g@chatroom", (image_row, "db", {2: "wxid_b"}), {}, "me")
        self.assertEqual(other["mentions"], [])

    def test_render_row_strips_confirmed_custom_sender_prefix(self):
        source = WeChatSource(factory=lambda: None, classifier=classify)
        db = SimpleNamespace(account="synthetic", _msg_type_name=lambda _: "文本")
        # 自定义微信号（无 wxid_ 标记）作为聚合同步前缀：等于本消息发送者才剥离。
        row = (1, 1, 2, 123, "wyz976711833:重置了摆姆的", None, 3, 4)
        message = source._render_row(db, "g@chatroom", (row, "db", {2: "wyz976711833"}), {}, "me")
        self.assertEqual(message["text"], "重置了摆姆的")
        # 他人 ID 前缀不是本消息发送者的标识，属于真实内容。
        other = source._render_row(db, "g@chatroom",
                                   ((2, 1, 2, 124, "tbono1:哈哈这条是我的", None, 5, 6),
                                    "db", {2: "wyz976711833"}), {}, "me")
        self.assertEqual(other["text"], "tbono1:哈哈这条是我的")


class MentionStoreTests(unittest.TestCase):
    def setUp(self):
        self.temporary, self.path = store_at("store.sqlite3")
        self.addCleanup(self.temporary.cleanup)
        self.store = ResultStore(self.path)

    def row(self, identifier, sort, text, mentions=None):
        return {"id": identifier, "_sort": sort, "senderId": "wxid_a", "senderName": "张三",
                "kind": "text", "type": "文本", "text": text, "time": 1000 + sort[0],
                "mentions": mentions}

    def test_mentions_roundtrip_and_search(self):
        rows = [self.row("m1", [1, "0.db", 1], f"@李四{AT}开会啦", ["李四"]),
                self.row("m2", [2, "0.db", 2], "普通消息", [])]
        inserted = self.store.group_messages_put("acc", "g@chatroom", rows)
        self.assertEqual(inserted, 2)
        page = self.store.group_messages_window("acc", "g@chatroom", [0, 10 ** 12])[0]
        self.assertEqual([m["mentions"] for m in page], [["李四"], []])
        hits = self.store.group_messages_search("acc", "g@chatroom", "开会")
        self.assertEqual(hits[0]["mentions"], ["李四"])

    def test_mentions_derive_from_text_when_absent(self):
        rows = [self.row("m3", [3, "0.db", 3], f"@王五{AT}@李四{AT}都来", None)]
        self.store.group_messages_put("acc", "g@chatroom", rows)
        page = self.store.group_messages_window("acc", "g@chatroom", [0, 10 ** 12])[0]
        self.assertEqual(page[0]["mentions"], ["王五", "李四"])

    def test_malformed_mentions_are_cleaned(self):
        rows = [self.row("m4", [4, "0.db", 4], f"@李四{AT}在", ["李四", 7, "  ", "李四"])]
        self.store.group_messages_put("acc", "g@chatroom", rows)
        with self.store.connect() as conn:
            raw = conn.execute("SELECT mentions FROM group_messages_v1 WHERE id='m4'").fetchone()[0]
        self.assertEqual(self.store._mentions_list(raw), ["李四"])

    def test_legacy_database_migration_backfills_mentions(self):
        legacy = self.path.with_name("legacy.sqlite3")
        conn = sqlite3.connect(legacy)
        conn.execute("CREATE TABLE group_messages_v1 (account TEXT NOT NULL, session TEXT NOT NULL, "
                     "id TEXT NOT NULL, sort_seq INTEGER NOT NULL, shard TEXT NOT NULL, local_id INTEGER NOT NULL, "
                     "sender_id TEXT NOT NULL, sender_name TEXT NOT NULL, kind TEXT NOT NULL, "
                     "type TEXT NOT NULL, text TEXT NOT NULL, time INTEGER NOT NULL, reply_to TEXT, "
                     "content_hash TEXT NOT NULL, PRIMARY KEY(account,session,id))")
        conn.execute("INSERT INTO group_messages_v1 VALUES ('a','g@chatroom','m1',1,'0.db',1,"
                     "'wxid_a','张三','text','文本',?,1,NULL,'h')", (f"@李四{AT}开会啦",))
        conn.execute("INSERT INTO group_messages_v1 VALUES ('a','g@chatroom','m2',2,'0.db',2,"
                     "'wxid_b','李四','text','文本','普通消息',2,NULL,'h')")
        conn.execute("INSERT INTO group_messages_v1 VALUES ('a','g@chatroom','m3',3,'0.db',3,"
                     "'wxid_b','李四','other','文件','wxid_ref: 转发说明',3,NULL,'h')")
        conn.execute("INSERT INTO group_messages_v1 VALUES ('a','g@chatroom','m4',4,'0.db',4,"
                     "'wxid_b','李四','text','文本','群里聊到 wxid_mid 是正常内容',4,NULL,'h')")
        conn.commit()
        conn.close()
        store = ResultStore(legacy)
        page = store.group_messages_window("a", "g@chatroom", [0, 10 ** 12])[0]
        self.assertEqual([m["mentions"] for m in page], [["李四"], [], [], []])
        by_id = {m["id"]: m for m in page}
        # Confirmed leading identifiers are repaired; mid-text ones are real content.
        self.assertEqual(by_id["m3"]["text"], "转发说明")
        self.assertEqual(by_id["m4"]["text"], "群里聊到 wxid_mid 是正常内容")
        self.assertTrue(legacy.with_suffix(".pre-mentions.sqlite3").exists())
        self.assertTrue(legacy.with_suffix(".pre-mentions.sqlite3").stat().st_size > 0)

    def test_repair_pass_covers_already_migrated_store_with_custom_ids(self):
        """已带 mentions 列但 user_version=0 的库（上一版迁移产物）升级时补跑自定义 ID 前缀修复。"""
        upgraded = self.path.with_name("upgraded.sqlite3")
        store = ResultStore(upgraded)
        store.group_messages_put("a", "g@chatroom", [
            {"id": "m1", "_sort": [1, "0.db", 1], "senderId": "tbono1", "senderName": "宝",
             "kind": "text", "type": "文本", "text": "tbono1:今天天气不错", "time": 1000},
            {"id": "m2", "_sort": [2, "0.db", 2], "senderId": "wxid_b", "senderName": "李四",
             "kind": "text", "type": "文本", "text": "别人的 tbono1: 前缀是内容", "time": 2000}])
        with store.connect() as conn:
            conn.execute("PRAGMA user_version=0")
        reopened = ResultStore(upgraded)
        page = reopened.group_messages_window("a", "g@chatroom", [0, 10 ** 12])[0]
        by_id = {m["id"]: m for m in page}
        self.assertEqual(by_id["m1"]["text"], "今天天气不错")
        self.assertEqual(by_id["m2"]["text"], "别人的 tbono1: 前缀是内容")
        with reopened.connect() as conn:
            self.assertEqual(conn.execute("PRAGMA user_version").fetchone()[0], 3)

    def test_pat_notice_migration_reclassifies_cached_rows(self):
        """user_version=1 的库升级：拍一拍缓存行（文本与 appmsg 两种形态）重分类为系统通知。"""
        pat_store = self.path.with_name("pat.sqlite3")
        store = ResultStore(pat_store)
        store.group_messages_put("a", "g@chatroom", [
            {"id": "p1", "_sort": [1, "0.db", 1], "senderId": "", "senderName": "",
             "kind": "text", "type": "文本", "text": "“王昊坤”拍了拍“POP”的核弹[炸弹]", "time": 1000},
            {"id": "p2", "_sort": [2, "0.db", 2], "senderId": "wxid_b", "senderName": "李四",
             "kind": "text", "type": "文本", "text": "我刚才拍了拍狗，好可爱", "time": 2000},
            {"id": "p3", "_sort": [3, "0.db", 3], "senderId": "", "senderName": "",
             "kind": "other", "type": "文件/链接/卡片", "text": "“暹”拍了拍“POP”的核弹[炸弹]", "time": 3000},
            {"id": "p4", "_sort": [4, "0.db", 4], "senderId": "wxid_c", "senderName": "丙",
             "kind": "other", "type": "文件/链接/卡片", "text": "我拍了拍 “顺哥” /:basketball", "time": 4000}])
        with store.connect() as conn:
            conn.execute("PRAGMA user_version=1")
        reopened = ResultStore(pat_store)
        page = reopened.group_messages_window("a", "g@chatroom", [0, 10 ** 12])[0]
        by_id = {m["id"]: m for m in page}
        self.assertEqual((by_id["p1"]["kind"], by_id["p1"]["text"]), ("system", ""))
        self.assertEqual((by_id["p3"]["kind"], by_id["p3"]["text"]), ("system", ""))
        self.assertEqual((by_id["p4"]["kind"], by_id["p4"]["text"]), ("system", ""))
        self.assertEqual(by_id["p2"]["text"], "我刚才拍了拍狗，好可爱")
        self.assertEqual(reopened.group_messages_search("a", "g@chatroom", "核弹"), [])
        with reopened.connect() as conn:
            self.assertEqual(conn.execute("PRAGMA user_version").fetchone()[0], 3)

    def test_legacy_repair_single_polluted_message_contract(self):
        """合成旧缓存副本：一条消息同时含错误 ID 与 @昵称，修复后各验收点成立。"""
        legacy = self.path.with_name("acceptance.sqlite3")
        conn = sqlite3.connect(legacy)
        conn.execute("CREATE TABLE group_messages_v1 (account TEXT NOT NULL, session TEXT NOT NULL, "
                     "id TEXT NOT NULL, sort_seq INTEGER NOT NULL, shard TEXT NOT NULL, local_id INTEGER NOT NULL, "
                     "sender_id TEXT NOT NULL, sender_name TEXT NOT NULL, kind TEXT NOT NULL, "
                     "type TEXT NOT NULL, text TEXT NOT NULL, time INTEGER NOT NULL, reply_to TEXT, "
                     "content_hash TEXT NOT NULL, PRIMARY KEY(account,session,id))")
        polluted = f"wxid_ref: @李四{AT}今晚打游戏吗"
        conn.execute("INSERT INTO group_messages_v1 VALUES ('a','g@chatroom','m1',1,'0.db',1,"
                     "'wxid_a','张三','text','文本',?,1,NULL,'old-hash')", (polluted,))
        conn.execute("INSERT INTO group_messages_v1 VALUES ('a','g@chatroom','m2',2,'0.db',2,"
                     "'wxid_b','李四','text','文本','普通消息不受影响',2,NULL,'h2')")
        conn.commit()
        conn.close()
        store = ResultStore(legacy)
        with store.connect() as check:
            row = check.execute("SELECT id,text,mentions FROM group_messages_v1 "
                                "WHERE session='g@chatroom' AND id='m1'").fetchone()
        # 原消息 ID 不变；正文剥离错误 ID 前缀，@昵称保留在展示正文且进入 mentions。
        self.assertEqual(row[0], "m1")
        self.assertEqual(row[1], f"@李四{AT}今晚打游戏吗")
        self.assertEqual(store._mentions_list(row[2]), ["李四"])
        # 旧错误 ID 正文不再被搜索命中；真实聊天内容仍可检索。
        self.assertEqual(store.group_messages_search("a", "g@chatroom", "wxid_ref"), [])
        self.assertEqual([hit["id"] for hit in store.group_messages_search("a", "g@chatroom", "今晚")], ["m1"])
        # 其他消息缓存不失效：正文与指纹原样保留。
        with store.connect() as check:
            other = check.execute("SELECT text,content_hash FROM group_messages_v1 "
                                  "WHERE session='g@chatroom' AND id='m2'").fetchone()
        self.assertEqual(other, ("普通消息不受影响", "h2"))


class MentionAnalysisTests(unittest.TestCase):
    def test_keyword_counts_exclude_mention_tokens(self):
        self.assertEqual(dict(keyword_counts([f"@张三{AT}good morning everyone"])),
                         dict(keyword_counts(["good morning everyone"])))
        self.assertNotIn("张三", keyword_counts([f"@张三{AT}good morning"]))

    def test_text_items_drop_mention_only_messages(self):
        items = [{"id": "1", "kind": "text", "text": f"@张三{AT}"},
                 {"id": "2", "kind": "text", "text": f"@张三{AT}开会"},
                 {"id": "3", "kind": "text", "text": ""}]
        self.assertEqual([item["id"] for item in BatchEngine.text_items(items)], ["2"])


if __name__ == "__main__":
    unittest.main()
