"""Group extension snapshots, using only synthetic stores, messages and models."""
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

import test_api_insights
from group_plus import analyze
from message_contracts import api_insight_scope
from model_source import LOCAL_SOURCE_ID
from payload_crypto import ENVELOPE
from plus_cache import FEATURES, STYLES, cache
from result_store import ResultStore
from test_payload_crypto import cipher


class PlusCacheTests(unittest.TestCase):
    activate = test_api_insights.ApiInsightTests.activate

    def setUp(self):
        test_api_insights.ApiInsightTests.setUp(self)
        self.analyzer.analysis_version = Mock(return_value="synthetic-local-v1")
        self.analyzer.model_generate = Mock(return_value={"text": '{"summary":"合成"}'})
        self.body = dict(account=self.source.account, user="group@chatroom", sourceId=LOCAL_SOURCE_ID,
                         bounds=[1000, 2000], versions=dict.fromkeys(FEATURES, "prompt-v1"))

    def api(self, model="test-model"):
        self.body["sourceId"] = self.activate(model)["sourceId"]

    def request(self, action="open", **changes):
        return cache(self.backend, {**self.body, "action": action, **changes})

    def save(self, feature, **changes):
        self.assertEqual(self.request("save", feature=feature, **{"value": {"saved": feature}, **changes}),
                         {"ok": True})

    def test_encrypted_roundtrip_after_reopening_database(self):
        self.api()
        root = Path(self.temp.name)
        path, key = root / "protected.sqlite3", root / "runtime" / "analysis-key.bin"
        account, workdir, _ = self.backend._scoped_identity()
        value = {"sample": "仅供测试 synthetic-private", "cursor": [1, "shard", 2]}
        store = ResultStore(path, cipher=cipher(key))
        with patch.object(self.backend, "_scoped_identity", return_value=(account, workdir, store)):
            self.save("stats", value=value)
            self.save("topics", value=value)
            self.save("awards", value=value)
        with store.connect() as conn:
            rows = conn.execute("SELECT digest,payload FROM group_plus_v1").fetchall()
        self.assertEqual(len(rows), 3)
        for digest, payload in rows:
            self.assertTrue(payload.startswith(ENVELOPE))
            self.assertNotIn("synthetic-private", digest + payload)
        reopened = ResultStore(path, cipher=cipher(key))
        with patch.object(self.backend, "_scoped_identity", return_value=(account, workdir, reopened)):
            snapshot = self.request()
            self.assertEqual(snapshot["stats"], value)
            self.assertEqual(snapshot["awards"], value)
            self.assertEqual(snapshot["ai"], {"topics": value})
            self.assertEqual(snapshot["profiles"], {})
        self.analyzer.model_generate.assert_not_called()

    def test_group_range_account_source_and_clear_isolation(self):
        self.save("stats", value={"source": "local"})
        self.api()
        self.assertIsNone(self.request()["stats"])
        self.save("stats")
        for scope in (dict(user="other@chatroom"), dict(bounds=[1000, 2001])):
            self.assertIsNone(self.request(**scope)["stats"])
        for scope in (dict(user="private"), dict(account="other"), dict(sourceId="other")):
            with self.assertRaises(ValueError):
                self.request(**scope)
        original = self.body["sourceId"]
        self.api("second-model")
        self.assertNotEqual(original, self.body["sourceId"])
        self.assertIsNone(self.request()["stats"])
        self.save("stats")
        account, _, store = self.backend._scoped_identity()
        store.clear_analysis_cache(account, original)
        self.assertEqual(self.request()["stats"], {"saved": "stats"})
        store.clear_scope(account, self.body["user"], self.body["sourceId"])
        self.assertIsNone(self.request()["stats"])
        self.api()
        self.assertIsNone(self.request()["stats"])
        self.backend.model_source_activate({"mode": "local"})
        self.body["sourceId"] = LOCAL_SOURCE_ID
        self.assertEqual(self.request()["stats"], {"source": "local"})
        store.clear_scope(account, self.body["user"], LOCAL_SOURCE_ID, subject="friend")
        self.assertIsNone(self.request()["stats"])

    def test_versions_and_statistics_gate(self):
        self.api()
        self.save("roles")
        self.assertEqual(self.request()["ai"], {})
        self.save("stats")
        self.save("topics")
        changed = dict(self.body["versions"], roles="prompt-v2")
        self.assertEqual(set(self.request(versions=changed)["ai"]), {"topics"})
        with patch("plus_cache.SYSTEM", "new instructions"):
            self.assertEqual(self.request()["ai"], {})
            self.assertIsNotNone(self.request()["stats"])
        with patch.object(self.backend.api_portrait_analyzer, "portrait_version", return_value="new-api"):
            self.assertIsNone(self.request()["stats"])
        with patch("plus_cache.FINE_LABEL_SCHEMA", "changed"):
            self.assertIsNone(self.request()["stats"])
        self.analyzer.analysis_version.return_value = "new-local"
        self.assertEqual(set(self.request()["ai"]), {"topics", "roles"})
        self.analyzer.analysis_version.assert_not_called()
        self.backend.model_source_activate({"mode": "local"})
        self.body["sourceId"] = LOCAL_SOURCE_ID
        self.save("stats")
        self.save("awards")
        self.assertEqual(self.request()["awards"], {"saved": "awards"})
        self.analyzer.analysis_version.return_value = "synthetic-local-v1"
        self.assertIsNone(self.request()["stats"])
        self.assertIsNone(self.request().get("awards"))
        self.analyzer.model_generate.assert_not_called()

    def test_reset_clears_all_styles_and_batches_only_in_selected_window(self):
        self.api()
        other = [2001, 3000]
        for bounds in (self.body["bounds"], other):
            self.save("stats", bounds=bounds)
            self.save("network", bounds=bounds)
            for style in STYLES:
                self.save("fun", bounds=bounds, style=style, value={"style": style})
                self.assertEqual(self.request(bounds=bounds)["ai"][style], {"style": style})
        body = dict(self.body, approved=True, key="comments", instruction="写短评", data=["合成"])
        for bounds in (self.body["bounds"], other, other, self.body["bounds"]):
            analyze(self.backend, dict(body, bounds=bounds))
        self.assertEqual(self.analyzer.model_generate.call_count, 2)
        self.request("reset", feature="fun", style=STYLES[0])
        self.assertEqual(set(self.request()["ai"]), {"network"})
        self.assertEqual(set(self.request(bounds=other)["ai"]), {"network", *STYLES})
        analyze(self.backend, dict(body, bounds=other))
        self.assertEqual(self.analyzer.model_generate.call_count, 2)
        analyze(self.backend, body)
        self.assertEqual(self.analyzer.model_generate.call_count, 3)

    def test_labels_only_read_selected_ids_from_current_source_and_schema(self):
        self.assertEqual(self.request("labels", ids=["s1"]), {"labels": {}})
        self.api()
        account, _, store = self.backend._scoped_identity()
        source = self.body["sourceId"]
        label = {"status": "ok", "emotion": "期待", "intent": "邀约"}
        store.save_api_insights(account, self.body["user"], api_insight_scope(source),
                                [(row, label) for row in self.source.rows[:2]])
        store.save_api_insights(account, self.body["user"], source + ":old", [(self.source.rows[2], label)])
        self.assertEqual(self.request("labels", ids=["o1", "o2"]), {"labels": {"o1": label}})
        self.assertEqual(self.request("labels", ids=[]), {"labels": {}})
        self.assertEqual(self.request("labels", ids=["s1"], user="other@chatroom"), {"labels": {}})
        for ids in (None, "s1", ["s1", 2], ["s1"] * 201):
            with self.assertRaises(ValueError):
                self.request("labels", ids=ids)
        self.api("other-model")
        self.assertEqual(self.request("labels", ids=["s1"]), {"labels": {}})
        self.assertEqual(self.analyzer.calls, [])

    def test_invalid_requests_suspension_and_reset_during_write(self):
        for bounds in (None, [1], [True, 1], [2, 1], [1, 8640000000000001]):
            with self.assertRaises(ValueError):
                self.request(bounds=bounds)
        for changes in (dict(versions={}), dict(feature="unknown"),
                        dict(feature="fun", style="invalid"), dict(value=[])):
            with self.assertRaises(ValueError):
                self.request("save", **{"feature": "stats", "value": {}, **changes})
        with self.assertRaises(ValueError):
            self.request("reset", feature="stats")
        with patch.object(self.backend, "_analysis_epoch", side_effect=[1, 1, 2]):
            with self.assertRaises(ValueError):
                self.save("stats")
        self.assertIsNone(self.request()["stats"])
        account, _, store = self.backend._scoped_identity()
        store.suspend_cache(account, LOCAL_SOURCE_ID)
        for action in ("open", "labels", "save", "reset"):
            with self.assertRaisesRegex(ValueError, "suspended"):
                self.request(action, ids=[], feature="roles", value={"x": 1})


    def test_rolling_range_candidates_are_source_and_prompt_scoped(self):
        self.api()
        rows = [{"id": str(i), "time": i} for i in (1000, 2000)]
        self.save("stats", value={"lineage": "test", "messages": rows})
        self.save("topics", value={"lineage": "test", "size": 2, "value": {"labels": {"2000": "甲"}}})
        changes = dict(bounds=[1500, 2500], overlap=True)
        self.assertEqual(self.request(**changes)["overlap"]["rows"], rows[1:])
        self.assertNotIn("overlap", self.request(**changes, versions=dict(self.body["versions"], topics="new")))
        self.api("second")
        self.assertNotIn("overlap", self.request(**changes))


if __name__ == "__main__":
    unittest.main()
