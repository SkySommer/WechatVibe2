"""Synthetic cache and resume checks. No source history or external model required."""
import json
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

import test_api_insights
from api_portrait_statistics import empty_statistics
from backend_contracts import LOCAL_SOURCE_ID
from batch_state import BatchStateStore, BATCH_VERSION
from group_plus import analyze
from group_snapshots import dispatch, FEATURES, STYLES
from message_contracts import api_insight_scope
from payload_crypto import ENVELOPE
from portrait_contracts import api_portrait_scope
from profile_state import empty_state
from result_store import ResultStore
from test_payload_crypto import cipher


class SnapshotTests(unittest.TestCase):
    activate = test_api_insights.ApiInsightTests.activate

    def setUp(self):
        test_api_insights.ApiInsightTests.setUp(self)
        self.analyzer.analysis_version = Mock(return_value="local-test")
        self.analyzer.model_generate = Mock(return_value={"text": '{"summary":"合成"}'})
        self.user = "room@chatroom"
        self.account = self.source.account
        self.params = dict(account=self.account, user=self.user, sourceId=LOCAL_SOURCE_ID,
                           versions=dict.fromkeys(FEATURES, "test1"), bounds=[10, 20])

    def request(self, **kwargs):
        return dispatch(self.backend, {**self.params, "action": "open", **kwargs})

    def save(self, feature, value, **kwargs):
        return self.request(action="save", feature=feature, value=value, **kwargs)

    def test_restart_is_read_only_and_encrypted(self):
        root = Path(self.temp.name)
        path = root / "protected.sqlite3"
        key = root / "runtime" / "analysis-key.bin"
        account, workdir, _ = self.backend._scoped_identity()
        def connection():
            return patch.object(self.backend, "_scoped_identity",
                                return_value=(account, workdir, ResultStore(path, cipher=cipher(key))))
        with connection():
            self.save("stats", {"messages": ["synthetic text"]})
            for name in [item for item in FEATURES if item != "fun"]:
                self.save(name, {"result": name})
            for style in STYLES:
                self.save("fun", {"result": style}, style=style)
        with connection():
            snapshot = self.request(latest=True, bounds=[20, 30])
            self.assertEqual(snapshot["lastBounds"], [10, 20])
            self.assertEqual(snapshot["stats"]["messages"], ["synthetic text"])
            self.assertEqual(set(snapshot["ai"]), {name for name in FEATURES if name != "fun"} | set(STYLES))
        with ResultStore(path).connect() as db:
            for payload, in db.execute("SELECT payload FROM group_plus_v1"):
                self.assertTrue(payload.startswith(ENVELOPE))
                self.assertNotIn("synthetic text", payload)
        self.analyzer.model_generate.assert_not_called()
        self.assertEqual(self.source.history_pages, 0)

    def test_isolation_and_clear(self):
        self.save("stats", {"token": "local"})
        self.assertIsNone(self.request(user="other@chatroom")["stats"])
        self.assertIsNone(self.request(bounds=[11, 21])["stats"])
        for change in (dict(account="other"), dict(sourceId="other"), dict(user="friend"), dict(bounds=[3, 2])):
            with self.assertRaises(ValueError):
                self.request(**change)
        # Stats are model-independent checkpoints: analyzer revisions and model
        # switches reuse them instead of recomputing.
        self.analyzer.analysis_version.return_value = "changed"
        self.assertEqual(self.request()["stats"]["token"], "local")
        self.params["sourceId"] = self.activate()["sourceId"]
        self.assertEqual(self.request()["stats"]["token"], "local")
        self.save("stats", {"token": "remote"})
        self.save("roles", {"cards": []})
        self.save("network", {"summary": "ok"})
        result = self.request(versions={**self.params["versions"], "roles": "test2"})
        self.assertEqual(set(result["ai"]), {"network"})
        self.assertEqual(result["stats"]["token"], "remote")
        store = self.backend._scoped_identity()[2]
        store.clear_analysis_cache(self.account, self.params["sourceId"])
        # Per-source cache clears never remove the shared stats layer.
        self.assertEqual(self.request()["stats"]["token"], "remote")
        self.backend.model_source_activate({"mode": "local"})
        self.analyzer.analysis_version.return_value = "local-test"
        self.params["sourceId"] = LOCAL_SOURCE_ID
        self.assertEqual(self.request()["stats"]["token"], "remote")
        # A scope clear retires the session's shared checkpoints too.
        store.clear_scope(self.account, self.user, LOCAL_SOURCE_ID)
        self.assertIsNone(self.request()["stats"])

    def test_partial_pages_and_expanded_end_date(self):
        self.save("stats", {"token": "old"})
        self.save("topics", {"partial": True})
        self.params["bounds"] = [10, 30]
        self.save("pending", dict(pages=[[{"id": "p1", "_sort": [11, "s", 1], "time": 11,
                                           "senderId": "a", "senderName": "甲", "kind": "text",
                                           "type": "文本", "text": "一"}]],
                                   first=True, base="old:1", before="a"))
        for _ in range(2):
            self.save("pending", dict(pages=[[{"id": "p2", "_sort": [12, "s", 2], "time": 12,
                                               "senderId": "b", "senderName": "乙", "kind": "text",
                                               "type": "文本", "text": "二"}]],
                                      before="b", done=True, matched=True))
        result = self.request(latest=True)
        self.assertEqual([[m["id"] for m in page] for page in result["pending"]["pages"]],
                         [["p1", "p2"]])
        self.assertEqual(result["pending"]["before"], "b")
        self.assertTrue(result["pending"]["matched"])
        self.assertEqual(result["stats"]["token"], "old")
        self.save("stats", {"token": "new"})
        self.assertIsNone(self.request()["pending"])
        self.assertTrue(self.request()["ai"]["topics"]["partial"])
        self.assertEqual(self.request(bounds=[10, 20])["stats"]["token"], "old")

    def test_reuse_group_batch_and_legacy_member(self):
        store = self.backend._scoped_identity()[2]
        BatchStateStore(store)
        state = empty_state()
        state.update(count=7, targetCount=7, words={"合成样例": 5})
        with store.connect() as db:
            db.execute("INSERT INTO batch_progress_v1 "
                       "(account,session,base_version,subject,batch_version,char_offset,context_json,state_json) "
                       "VALUES (?,?,'local-test','',?,0,'[]',?)",
                       (self.account, self.user, BATCH_VERSION, json.dumps(state)))
            db.execute("INSERT INTO profile_state_v1 VALUES (?,?,'local-test','member',1,?)",
                       (self.account, self.user, json.dumps(state)))
        profiles = self.request()["profiles"]
        self.assertEqual(profiles[self.user]["analyzedCount"], 7)
        self.assertEqual(profiles["member"]["keywords"], profiles[self.user]["keywords"])
        self.assertEqual(self.source.history_pages, 0)
        self.analyzer.model_generate.assert_not_called()

    def test_reuse_api_statistics_and_labels(self):
        source = self.params["sourceId"] = self.activate()["sourceId"]
        store = self.backend._scoped_identity()[2]
        stats = empty_statistics(self.analyzer.portrait_version())
        stats["state"].update(count=4, targetCount=4)
        with store.connect() as db:
            db.execute("INSERT INTO api_portrait_v1 VALUES (?,?,?,?,NULL,NULL,'x','{}','[]',1,0,4,12,'{}',?)",
                       (self.account, self.user, api_portrait_scope(source), self.user,
                        store.cipher.dumps({"portraitStatistics": stats})))
            db.execute("INSERT INTO api_insights_v1 VALUES (?,?,?,'3',1,'shard',4,?)",
                       (self.account, self.user, api_insight_scope(source), json.dumps({"intent": "邀约"})))
        self.assertEqual(self.request()["profiles"][self.user]["analyzedCount"], 4)
        self.assertEqual(self.request(action="labels", ids=["3"])["labels"]["3"]["intent"], "邀约")
        self.params["sourceId"] = self.activate("different")["sourceId"]
        self.assertFalse(self.request()["profiles"])
        self.assertFalse(self.request(action="labels", ids=["3"])["labels"])
        self.analyzer.model_generate.assert_not_called()

    def test_resume_approved_batch_and_block_after_stop(self):
        self.params["sourceId"] = self.activate()["sourceId"]
        body = dict(self.params, key="network", instruction="合成", approved=True, version="1", data=["a"])
        for _ in range(2):
            analyze(self.backend, body)
        self.assertEqual(self.analyzer.model_generate.call_count, 1)
        analyze(self.backend, dict(body, version="2"))
        self.backend._stop_group(self.account, self.user)
        with self.assertRaisesRegex(RuntimeError, "stopped"):
            analyze(self.backend, dict(body, data=["b"]))
        self.assertEqual(self.analyzer.model_generate.call_count, 2)
        self.request()
