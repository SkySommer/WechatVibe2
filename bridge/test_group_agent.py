"""Layer-3 agent checks: controlled query caps and the bounded orchestration loop."""

import json
import unittest
from unittest.mock import Mock, patch

import agent_tools
import test_api_insights
from agent_tools import AgentQueries, BudgetExhausted
from group_agent import run_agent, MAX_ROUNDS


class GroupAgentTests(unittest.TestCase):
    setUp = test_api_insights.ApiInsightTests.setUp
    activate = test_api_insights.ApiInsightTests.activate

    def seed(self, store):
        account, session = self.source.account, "g@chatroom"
        base = 1700000000000
        rows = [
            {"id": "m1", "_sort": [10, "s", 1], "senderId": "a", "senderName": "甲", "kind": "text",
             "type": "文本", "text": "周末组织桌游局", "time": base},
            {"id": "m2", "_sort": [11, "s", 2], "senderId": "b", "senderName": "乙", "kind": "text",
             "type": "文本", "text": "算我一个", "time": base + 60000, "replyToUser": "m1"},
            {"id": "m3", "_sort": [12, "s", 3], "senderId": "c", "senderName": "丙", "kind": "text",
             "type": "文本", "text": "桌游加一", "time": base + 120000, "replyToUser": "m1"},
        ]
        with store.connect() as conn:
            store.group_messages_put(account, session, rows, conn=conn)
        return account, session

    def test_agent_query_surface_and_caps(self):
        store = self.backend._scoped_identity()[2]
        account, session = self.seed(store)
        queries = AgentQueries(store, account, session, "src:plus", "v1")
        overview = queries.run("overview", {})
        self.assertEqual(overview["count"], 3)
        self.assertEqual(overview["members"], 3)
        self.assertEqual(overview["days"][0]["count"], 3)
        self.assertEqual(sorted(item["senderId"] for item in queries.run("member_stats", {})),
                         ["a", "b", "c"])
        self.assertEqual(sorted(item["count"] for item in queries.run("reply_pairs", {})),
                         [1, 1])
        hits = queries.run("search_messages", {"query": "桌游", "limit": 99})
        self.assertEqual(len(hits), 2)
        # The per-tool cap clamps oversized client requests.
        self.assertEqual(queries._clamped({"limit": 99}, 30), 30)
        self.assertEqual(queries.run("bogus_tool", {}), {"error": "unknown tool"})
        self.assertEqual(queries.run("search_messages", {}),
                         {"error": "search query required"})
        self.assertEqual(queries.run("member_profiles", {}), {})
        # Saved member stage summaries surface through the same tool.
        store.group_plus_save((account, session, "src:plus",
                               "view/x/member_summaries/d"),
                              {"summaries": [{"id": "a", "content": "组织桌游",
                                              "evidence": ["m1"]}]})
        profiles = queries.run("member_profiles", {})
        self.assertEqual(profiles["_memberSummaries"]["sourceId"], "src:plus")
        self.assertEqual(profiles["_memberSummaries"]["items"],
                         [{"memberId": "a", "summary": "组织桌游", "evidence": ["m1"]}])
        # The run budget bounds total returned characters.
        queries.remaining = 5
        with self.assertRaises(BudgetExhausted):
            queries.run("overview", {})

    def test_agent_loop_executes_queries_then_answers(self):
        generate = self.analyzer.model_generate = Mock(side_effect=[
            {"text": json.dumps({"queries": [{"tool": "overview", "args": {}},
                                             {"tool": "bogus_tool", "args": {}}]})},
            {"text": '好的。<think>推理</think>{"answer":{"summary":"三人小群，互动集中在桌游邀约","evidence":["m1"]}}'},
        ])
        source_id = self.activate()["sourceId"]
        store = self.backend._scoped_identity()[2]
        account, session = self.seed(store)
        result = run_agent(self.backend, {
            "account": account, "user": session, "sourceId": source_id,
            "instruction": "分析这个群的结构", "approved": True})
        self.assertEqual(result["answer"],
                         {"summary": "三人小群，互动集中在桌游邀约", "evidence": ["m1"]})
        self.assertEqual(result["rounds"], 2)
        self.assertEqual(generate.call_count, 2)
        # The second round's prompt must contain the executed tool results.
        second_prompt = generate.call_args_list[1].args[5]
        self.assertIn("overview", second_prompt)
        self.assertIn('"count":3', second_prompt)
        self.assertIn("unknown tool", second_prompt)

    def test_agent_loop_budget_note_and_round_cap(self):
        generate = self.analyzer.model_generate = Mock(return_value={
            "text": json.dumps({"queries": [{"tool": "search_messages",
                                             "args": {"query": "桌游", "limit": 5}}]})})
        source_id = self.activate()["sourceId"]
        store = self.backend._scoped_identity()[2]
        account, session = self.seed(store)

        original_init = AgentQueries.__init__

        def tiny_init(queries_self, *args, **kwargs):
            original_init(queries_self, *args, **kwargs)
            queries_self.remaining = 1

        with patch.object(agent_tools.AgentQueries, "__init__", tiny_init):
            result = run_agent(self.backend, {
                "account": account, "user": session, "sourceId": source_id,
                "instruction": "分析", "approved": True})
        self.assertIsNone(result["answer"])
        self.assertTrue(result["partial"])
        self.assertEqual(result["rounds"], MAX_ROUNDS)
        self.assertIn("预算已用尽", json.dumps(result["transcript"], ensure_ascii=False))
        self.assertEqual(generate.call_count, MAX_ROUNDS)

    def test_agent_request_validation(self):
        source_id = self.activate()["sourceId"]
        store = self.backend._scoped_identity()[2]
        account, session = self.seed(store)
        body = {"account": account, "user": session, "sourceId": source_id,
                "instruction": "分析", "approved": True}
        for changes in (dict(approved=False), dict(sourceId="other"), dict(user="friend"),
                        dict(instruction=""), dict(bounds=[5, 1])):
            with self.assertRaises(ValueError):
                run_agent(self.backend, {**body, **changes})


if __name__ == "__main__":
    unittest.main()
