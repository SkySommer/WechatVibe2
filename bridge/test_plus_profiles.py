"""Synthetic read-only reuse of the upstream portrait stores."""
from contextlib import contextmanager
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from api_portrait_statistics import empty_statistics
from backend_contracts import LOCAL_SOURCE_ID
from batch_state import BatchStateStore
from plus_profiles import profiles
from portrait_contracts import api_portrait_scope
from profile_signals import STYLE_LABELS
from result_store import ResultStore


GROUP = "test@chatroom"
API = "a" * 32


def statistics(version="api-current", count=3):
    data = empty_statistics(version)
    data["state"].update(count=count, targetCount=count, moodCount=1,
                         mood={"happy": {"label": "愉快", "sum": 1, "weighted": 0}},
                         styleCount=1, style=dict.fromkeys(STYLE_LABELS, .7), words={"聚餐": count})
    return data


class ReadOnly:
    def __init__(self, store):
        self.store = store
        self.cipher = store.cipher
        self.cache_suspended = store.cache_suspended

    @contextmanager
    def connect(self):
        with self.store.connect() as conn:
            conn.execute("PRAGMA query_only=ON")
            yield conn


class PlusProfilesTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.store = ResultStore(Path(directory.name) / "test.sqlite")
        self.backend = SimpleNamespace(
            analyzer=SimpleNamespace(analysis_version=lambda: "local-current"),
            api_portrait_analyzer=SimpleNamespace(portrait_version=lambda: "api-current"))

    def read(self, source=LOCAL_SOURCE_ID):
        return profiles(self.backend, ReadOnly(self.store), "account", GROUP, source)

    def legacy(self, subject, version="local-current", account="account", user=GROUP):
        with self.store.connect() as conn:
            conn.execute("INSERT INTO profile_state_v1 VALUES (?,?,?,?,?,?)",
                         (account, user, version, subject, 1, json.dumps(statistics()["state"])))

    def api(self, subject, resume, source=API, complete=True):
        with self.store.connect() as conn:
            conn.execute("INSERT INTO api_portrait_v1 VALUES (?,?,?,?,NULL,NULL,'fp','{}','[]',0,?,3,4,?,?)",
                         ("account", GROUP, api_portrait_scope(source), subject, complete,
                          '{"summary":"unverified"}', self.store.cipher.dumps(resume)))

    def test_legacy_then_batch_precedence_and_scope(self):
        self.legacy("")
        self.legacy("friend")
        self.legacy("old", version="old")
        self.legacy("another", account="other")
        self.legacy("different", user="different@chatroom")
        saved = self.read()
        self.assertEqual(set(saved), {GROUP, "friend"})
        self.assertIn("群内成员", saved[GROUP]["summary"])
        self.assertEqual(saved["friend"]["analyzedCount"], 3)
        batch = BatchStateStore(self.store)
        batch.seed("account", GROUP, "local-current", "friend", statistics(count=7)["state"])
        batch.seed("account", GROUP, "old", "expired", statistics()["state"])
        batch.seed("account", GROUP, "local-current", "expired-batch", statistics()["state"])
        with self.store.connect() as conn:
            conn.execute("UPDATE batch_progress_v1 SET batch_version='expired' WHERE subject='expired-batch'")
        saved = self.read()
        self.assertEqual(set(saved), {GROUP, "friend"})
        self.assertEqual(saved["friend"]["analyzedCount"], 7)
        self.assertEqual(len(saved["friend"]["traits"]), 6)
        self.assertEqual(saved["friend"]["traits"][0]["val"], 70)
        self.assertEqual(saved["friend"]["mood"]["label"], "愉快")
        self.assertEqual(saved["friend"]["keywords"], [{"word": "聚餐", "count": 7}])
        self.assertEqual(set(saved["friend"]), {"traits", "keywords", "mood", "summary", "analyzedCount"})
        self.store.suspend_cache("account", LOCAL_SOURCE_ID)
        self.assertEqual(self.read(), {})

    def test_empty_batch_supersedes_legacy_and_unavailable_version_is_safe(self):
        self.legacy("reset")
        self.legacy("visible")
        BatchStateStore(self.store).seed("account", GROUP, "local-current", "reset", None)
        self.assertEqual(set(self.read()), {"visible"})

        def unavailable():
            raise RuntimeError("analysis version unavailable")

        self.backend.analyzer.analysis_version = unavailable
        self.assertEqual(self.read(), {})

    def test_api_scoped_compatible_statistics_only(self):
        self.api(GROUP, {"portraitStatistics": statistics()})
        self.api("friend", {"portraitStatistics": statistics(),
                            "portraitDisplayStatistics": statistics("old", 9)}, complete=False)
        self.api("other-source", {"portraitStatistics": statistics()}, source="b"*32)
        self.api("outdated", {"portraitStatistics": statistics("old")})
        self.api("corrupt", {"portraitStatistics": {"state": {"count": 100}}})
        self.api("legacy", {"portraitEvidence": {}})
        self.legacy("local")
        saved = self.read(API)
        self.assertEqual(set(saved), {GROUP, "friend"})
        self.assertEqual(saved["friend"]["analyzedCount"], 3)
        self.assertIn("群内成员", saved[GROUP]["summary"])
        self.assertNotIn("unverified", str(saved))
        self.assertEqual(set(self.read()), {"local"})
        self.store.suspend_cache("account", API)
        self.assertEqual(self.read(API), {})


if __name__ == "__main__":
    unittest.main()
