"""Shared-layer checks: model-independent checkpoints, standardized message table, compat reads."""

import unittest

import test_api_insights
from batch_state import BATCH_VERSION
from backend_contracts import FINE_LABEL_SCHEMA
from group_snapshots import dispatch, digest
from message_contracts import api_insight_scope


class GroupSharedLayerTests(unittest.TestCase):
    setUp = test_api_insights.ApiInsightTests.setUp
    activate = test_api_insights.ApiInsightTests.activate

    def rows(self):
        base = 1700000000000
        return [
            {"id": "m1", "_sort": [10, "s", 1], "senderId": "a", "senderName": "甲",
             "kind": "text", "type": "文本", "text": "早安", "time": base,
             "emotion": "平静", "intent": "问候"},
            {"id": "m2", "_sort": [11, "s", 2], "senderId": "b", "senderName": "乙",
             "kind": "text", "type": "文本", "text": "早，今天带书吗？", "time": base + 60000,
             "replyToUser": "a", "emotion": "期待", "intent": "询问"},
            {"id": "m3", "_sort": [12, "s", 3], "senderId": "a", "senderName": "甲",
             "kind": "text", "type": "文本", "text": "带啦", "time": base + 120000},
        ]

    def save(self, source_id, feature, value, bounds, style=None):
        request = {"account": self.source.account, "user": "g@chatroom", "sourceId": source_id,
                   "action": "save", "feature": feature, "bounds": bounds, "value": value}
        if style is not None:
            request["style"] = style
        dispatch(self.backend, request)

    def open(self, source_id, bounds):
        return dispatch(self.backend, {"account": self.source.account, "user": "g@chatroom",
                                       "sourceId": source_id, "action": "open", "bounds": bounds})

    def test_stats_shared_across_sources(self):
        first = self.activate()["sourceId"]
        bounds = [1700000000000, 1700086400000]
        stats = {"messages": [{"id": "m1"}], "token": "t1", "members": [], "network": {}}
        self.save(first, "stats", stats, bounds)
        second = self.activate(model="other-model", key="k2")["sourceId"]
        opened = self.open(second, bounds)
        self.assertEqual(opened["stats"], stats)
        self.assertEqual(opened["ai"], {})

    def test_pending_rows_land_in_shared_table(self):
        source_id = self.activate()["sourceId"]
        store = self.backend._scoped_identity()[2]
        account = self.source.account
        bounds = [1700000000000, 1700003000000]
        pages = [self.rows()]
        self.save(source_id, "pending", {"base": "empty", "first": True, "before": "c1",
                                         "done": True, "matched": False, "pages": pages}, bounds)
        self.assertEqual(store.group_messages_count(account, "g@chatroom"), 3)
        # Re-sending the same page must not duplicate rows.
        self.save(source_id, "pending", {"base": "empty", "first": False, "before": "c2",
                                         "done": True, "matched": True, "pages": pages}, bounds)
        self.assertEqual(store.group_messages_count(account, "g@chatroom"), 3)
        pending = self.open(source_id, bounds)["pending"]
        self.assertEqual(pending["done"], True)
        self.assertEqual([m["id"] for page in pending["pages"] for m in page],
                         ["m1", "m2", "m3"])
        for message in (m for page in pending["pages"] for m in page):
            self.assertNotIn("emotion", message)
            self.assertNotIn("intent", message)
        by_id = {m["id"]: m for page in pending["pages"] for m in page}
        self.assertEqual(by_id["m2"]["replyToUser"], "a")
        inventory = store.group_message_inventory_get(account, "g@chatroom")
        self.assertEqual(inventory["count"], 3)
        self.assertEqual(inventory["highwater"], "c2")
        # Rows outside the window must not leak into the reconstruction.
        self.save(source_id, "pending", {"base": "empty", "first": False, "before": "c3",
                                         "done": True, "matched": False,
                                         "pages": [[{"id": "m4", "_sort": [13, "s", 4],
                                                     "senderId": "b", "senderName": "乙",
                                                     "kind": "text", "type": "文本",
                                                     "text": "窗外", "time": 1699999999999}]]}, bounds)
        pending = self.open(source_id, bounds)["pending"]
        self.assertEqual([m["id"] for page in pending["pages"] for m in page], ["m1", "m2", "m3"])

    def test_pending_reset_hides_legacy_pages(self):
        source_id = self.activate()["sourceId"]
        store = self.backend._scoped_identity()[2]
        account = self.source.account
        bounds = [1700000000000, 1700003000000]
        self.save(source_id, "pending", {"base": "empty", "first": True, "before": "c1",
                                         "done": True, "matched": False,
                                         "pages": [self.rows()]}, bounds)
        self.save(source_id, "pending", {}, bounds)
        self.assertIsNone(self.open(source_id, bounds)["pending"])

    def test_clear_source_keeps_shared_layer(self):
        first = self.activate()["sourceId"]
        bounds = [1700000000000, 1700086400000]
        stats = {"messages": [], "token": "t2", "members": [], "network": {}}
        self.save(first, "stats", stats, bounds)
        self.backend._scoped_identity()[2].clear_analysis_cache(self.source.account, first)
        second = self.activate(model="other-model", key="k2")["sourceId"]
        self.assertEqual(self.open(second, bounds)["stats"], stats)

    def test_ai_results_stay_per_source(self):
        first = self.activate()["sourceId"]
        bounds = [1700000000000, 1700086400000]
        self.save(first, "stats", {"messages": [], "token": "t3", "members": [], "network": {}}, bounds)
        self.save(first, "topics", {"value": {"labels": {"m1": "日常"}}, "partial": False,
                                    "token": "t3", "size": 1, "last": "m1"}, bounds)
        opened = self.open(first, bounds)
        self.assertEqual(opened["ai"]["topics"]["value"], {"labels": {"m1": "日常"}})
        second = self.activate(model="other-model", key="k2")["sourceId"]
        self.assertEqual(self.open(second, bounds)["ai"], {})

    def test_search_aggregates_and_reply_pairs(self):
        source_id = self.activate()["sourceId"]
        store = self.backend._scoped_identity()[2]
        account, session = self.source.account, "g@chatroom"
        base = 1700000000000
        rows = [
            {"id": "m1", "_sort": [10, "s", 1], "senderId": "a", "senderName": "甲", "kind": "text",
             "type": "文本", "text": "今晚一起去聚餐吗", "time": base},
            {"id": "m2", "_sort": [11, "s", 2], "senderId": "b", "senderName": "乙", "kind": "text",
             "type": "文本", "text": "好呀 聚餐走起", "time": base + 60000, "replyToUser": "m1"},
            {"id": "m3", "_sort": [12, "s", 3], "senderId": "a", "senderName": "甲", "kind": "image",
             "type": "图片", "text": "[图片]", "time": base + 120000},
            {"id": "m4", "_sort": [13, "s", 4], "senderId": "b", "senderName": "乙", "kind": "text",
             "type": "文本", "text": "see you", "time": base + 180000, "replyToUser": "m3"},
        ]
        with store.connect() as conn:
            store.group_messages_put(account, session, rows, conn=conn)
        # Two-character Chinese phrases match through the per-character index.
        hits = store.group_messages_search(account, session, "聚餐")
        self.assertEqual([m["id"] for m in hits], ["m2", "m1"])
        self.assertEqual([m["id"] for m in store.group_messages_search(account, session, "聚餐", sender="b")], ["m2"])
        self.assertEqual([m["id"] for m in store.group_messages_search(account, session, "see")], ["m4"])
        self.assertEqual([m["id"] for m in store.group_messages_search(account, session, "聚餐", limit=1)], ["m2"])
        self.assertEqual([m["id"] for m in store.group_messages_search(
            account, session, "聚餐", bounds=[base, base + 60000])], ["m2", "m1"])
        with self.assertRaises(ValueError):
            store.group_messages_search(account, session, "  ")
        aggregates = store.group_member_aggregates(account, session)
        by_sender = {item["senderId"]: item for item in aggregates}
        self.assertEqual({item["senderId"] for item in aggregates}, {"a", "b"})
        self.assertEqual(by_sender["a"]["count"], 2)
        self.assertEqual(by_sender["a"]["kinds"], {"text": 1, "image": 1, "other": 0})
        self.assertEqual(by_sender["b"]["kinds"], {"text": 2, "image": 0, "other": 0})
        hour = int(base / 3600000 + 8) % 24
        self.assertEqual(by_sender["a"]["hours"][hour], 2)
        self.assertEqual(by_sender["a"]["first"], base)
        self.assertEqual(by_sender["b"]["last"], base + 180000)
        pairs = store.group_reply_pairs(account, session)
        self.assertEqual(pairs, [{"repliedTo": "a", "replier": "b", "count": 2}])
        self.assertEqual(store.group_reply_pairs(account, session, bounds=[base, base + 60000]),
                         [{"repliedTo": "a", "replier": "b", "count": 1}])

    def test_legacy_stats_fallback(self):
        from group_snapshots import Snapshots
        source_id = self.activate()["sourceId"]
        account, user = self.source.account, "g@chatroom"
        bounds = [1700000000000, 1700086400000]
        version = self.backend.api_portrait_analyzer.portrait_version()
        legacy_root = "view/" + digest(1, version, BATCH_VERSION, FINE_LABEL_SCHEMA,
                                       api_insight_scope(source_id + ":plus"))
        stats = {"messages": [], "token": "t4", "members": [], "network": {}}
        store = self.backend._scoped_identity()[2]
        store.group_plus_save((account, user, source_id + ":plus",
                               legacy_root + "/" + digest(bounds) + "/stats"), stats)
        store.group_plus_save((account, user, source_id + ":plus", legacy_root + "/last"),
                              self.backend._scoped_identity()[2].cipher.dumps(bounds))
        request = {"account": account, "user": user, "sourceId": source_id,
                   "action": "open", "bounds": bounds, "versions": {}}
        snapshots = Snapshots(store, (account, user, source_id + ":plus"), version,
                              {"bounds": bounds, "versions": {}})
        self.assertIsNone(snapshots.read(snapshots.key("stats")))
        self.assertEqual(dispatch(self.backend, request)["stats"], stats)


if __name__ == "__main__":
    unittest.main()
