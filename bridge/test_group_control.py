"""Scoped start/stop with a synthetic reader, a blocking provider and real checkpoints."""
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import Mock

import test_api_insights
from backend_service import Backend
from conversation_selection import ConversationSelectionStore
from test_real_backend import SyntheticAnalyzer, SyntheticSource

ROOM = "room@chatroom"


class GroupControlTests(unittest.TestCase):
    activate = test_api_insights.ApiInsightTests.activate

    def setUp(self):
        test_api_insights.ApiInsightTests.setUp(self)
        self.source.sessions = lambda: {"account": self.source.account, "sessions": [{"username": ROOM}]}
        self.backend.selection_store = ConversationSelectionStore(Path(self.temp.name) / "selection")
        self.analyzer.analysis_version = lambda: "local-version"
        self.backend.set_conversation_selected(self.source.account, ROOM, True)

    def toggle(self, enabled):
        return self.backend.set_conversation_requested(self.source.account, ROOM, enabled)

    def wait_idle(self):
        deadline = time.monotonic() + 5
        while self.backend.api_tasks.inflight and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertEqual(self.backend.api_tasks.inflight, 0)

    def test_registration_and_restart_never_run_inventory_or_issue_requests(self):
        self.activate()
        self.assertTrue(self.backend.profile(ROOM)["cachedOnly"])
        self.assertTrue(self.backend.model_portrait(ROOM)["cachedOnly"])
        self.assertEqual(self.source.history_pages, 0)
        self.assertEqual(self.source.profile_metadata_calls, 0)
        self.assertEqual(self.backend.api_tasks.inflight, 0)
        with self.assertRaisesRegex(RuntimeError, "group-analysis-stopped"):
            self.backend.start_model_portrait(self.source.account, ROOM)
        self.toggle(True)
        second = Backend(self.source, analyzer=self.analyzer, model_source_store=self.store,
                         store_factory=self.backend.store_factory, selection_store=self.backend.selection_store)
        self.addCleanup(second.shutdown)
        self.assertEqual(second.conversation_selection()["requestedSessions"], [])
        self.assertTrue(second.model_portrait(ROOM)["cachedOnly"])
        self.assertEqual(self.source.history_pages, 0)

    def test_stop_during_inventory_prevents_next_page(self):
        self.activate()
        self.toggle(True)
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        read = self.source.history_page

        def blocked(*args, **kwargs):
            entered.set()
            release.wait(5)
            return read(*args, **kwargs)

        self.source.history_page = blocked
        self.backend.model_portrait(ROOM)
        self.assertTrue(entered.wait(3))
        self.assertEqual(self.toggle(False)["stoppingSessions"], [ROOM])
        self.assertEqual(self.toggle(True)["requestedSessions"], [])
        release.set()
        self.wait_idle()
        self.assertEqual(self.source.history_pages, 1)
        self.assertNotIn("stoppingSessions", self.backend.conversation_selection())
        self.assertFalse(self.analyzer.portrait_calls)

    def test_stop_in_second_batch_preserves_first_and_restarts_once(self):
        self.source.rows = [
            {"id": f"m{i}", "side": "other", "kind": "text", "text": "合成消息" * 8,
             "senderId": "friend", "_sort": [i, "shard", i]} for i in range(1, 71)]
        self.activate(context_tokens=12288)
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        classify = self.analyzer.classify_portrait_batch

        def block_second(*args):
            response = classify(*args)
            if len(self.analyzer.portrait_calls) == 2:
                entered.set()
                release.wait(5)
            return response

        self.analyzer.classify_portrait_batch = block_second
        self.analyzer.cancel = Mock()
        self.toggle(True)
        first = self.backend.start_model_portrait(self.source.account, ROOM)["job"]["id"]
        self.assertTrue(entered.wait(3))
        self.assertEqual(first, self.backend.start_model_portrait(self.source.account, ROOM)["job"]["id"])
        self.assertEqual(self.toggle(False)["stoppingSessions"], [ROOM])
        self.analyzer.cancel.assert_called_once()
        release.set()
        self.wait_idle()
        self.assertEqual(len(self.analyzer.portrait_calls), 2)
        self.assertEqual(self.backend.model_portrait(ROOM)["progress"]["batchIndex"], 1)
        self.toggle(True)
        self.backend.start_model_portrait(self.source.account, ROOM)
        self.wait_idle()
        self.assertTrue(self.backend.model_portrait(ROOM)["progress"]["complete"])
        self.assertEqual(self.analyzer.portrait_calls[2], self.analyzer.portrait_calls[1])
        self.toggle(False)
        pages = self.source.history_pages
        cached = self.backend.model_portrait(ROOM)
        self.assertEqual(cached["progress"]["processed"], 70)
        self.assertEqual(pages, self.source.history_pages)

    def test_local_stop_drains_worker_then_resume_from_saved_cursor(self):
        source = SyntheticSource(Path(self.temp.name))
        source.sessions = self.source.sessions
        source.add(ROOM, 6)
        analyzer = SyntheticAnalyzer()
        local = Backend(source, analyzer, self.backend.store_factory, selection_store=self.backend.selection_store)
        self.addCleanup(local.shutdown)
        local.set_conversation_requested(source.account, ROOM, True)
        local.start(ROOM, "incremental", None)
        local.tasks.join()
        self.assertEqual(len(analyzer.calls), 6)
        source.add(ROOM, 5, start=6)
        analyzer.entered, analyzer.release = threading.Event(), threading.Event()
        self.addCleanup(analyzer.release.set)
        local.start(ROOM, "incremental", None)
        self.assertTrue(analyzer.entered.wait(3))
        stopped = local.set_conversation_requested(source.account, ROOM, False)
        self.assertEqual(stopped["stoppingSessions"], [ROOM])
        analyzer.release.set()
        local.tasks.join()
        self.assertEqual(len(analyzer.calls), 7)
        local.set_conversation_requested(source.account, ROOM, True)
        local.start(ROOM, "incremental", None)
        local.tasks.join()
        self.assertEqual(local.analysis(ROOM)["job"]["status"], "done")
        self.assertEqual(set(call[1] for call in analyzer.calls[:6]) &
                         set(call[1] for call in analyzer.calls[6:]), set())
        self.assertEqual(len(set(call[1] for call in analyzer.calls)), 11)


if __name__ == "__main__":
    unittest.main()
