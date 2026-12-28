"""Manual member alias mapping: persistence, isolation, and report-name overrides."""
import json
import unittest
from unittest.mock import Mock

import group_snapshots
import test_api_insights
from backend_contracts import LOCAL_SOURCE_ID
from profile_state import empty_state as empty_profile_state


class MemberAliasTests(unittest.TestCase):
    setUp = test_api_insights.ApiInsightTests.setUp
    activate = test_api_insights.ApiInsightTests.activate

    def test_alias_save_list_and_clear_roundtrip(self):
        account = self.source.account
        store = self.backend._scoped_identity()[2]
        saved = store.member_alias_save(account, "g@chatroom", [
            {"id": "wxid_a", "atName": "暹", "chatName": "Artorias", "reportName": "xt"},
            {"id": "wxid_b", "reportName": ""},
        ])
        self.assertEqual(saved, {"wxid_a": {"atName": "暹", "chatName": "Artorias", "reportName": "xt"}})
        self.assertEqual(store.member_alias_list(account, "other@chatroom"), {})
        saved = store.member_alias_save(account, "g@chatroom", [{"id": "wxid_a", "reportName": ""}])
        self.assertEqual(saved["wxid_a"], {"atName": "暹", "chatName": "Artorias"})
        store.member_alias_save(account, "g@chatroom",
                                [{"id": "wxid_a", "atName": "", "chatName": ""}])
        self.assertEqual(store.member_alias_list(account, "g@chatroom"), {})

    def test_alias_validation_rejects_bad_entries(self):
        store = self.backend._scoped_identity()[2]
        account = self.source.account
        for entries in ("nope", [{"id": "   "}], [{}],
                        [{"id": "a", "reportName": "x" * 201}], [{"id": 7}]):
            with self.subTest(entries=entries):
                with self.assertRaises(ValueError):
                    store.member_alias_save(account, "g@chatroom", entries)
        # 多历史别名的分隔串合法（上限 200 字符）。
        saved = store.member_alias_save(account, "g@chatroom",
                                        [{"id": "a", "atName": "暹、小明白,小明"}])
        self.assertEqual(saved["a"]["atName"], "暹、小明白,小明")

    def test_service_handlers_validate_scoped_account(self):
        backend = self.backend
        account = self.source.account
        saved = backend.member_alias_save({"account": account, "user": "g@chatroom",
                                           "entries": [{"id": "wxid_a", "reportName": "xt"}]})
        self.assertEqual(saved["aliases"], {"wxid_a": {"reportName": "xt"}})
        listed = backend.member_alias_list({"account": account, "user": "g@chatroom"})
        self.assertEqual(listed["aliases"], {"wxid_a": {"reportName": "xt"}})
        with self.assertRaises(ValueError):
            backend.member_alias_list({"account": account})
        with self.assertRaises(ValueError):
            backend.member_alias_list({"account": account, "user": "g@chatroom", "extra": 1})
        with self.assertRaises(ValueError):
            backend.member_alias_save({"account": account, "user": "g@chatroom", "entries": "x"})

    def test_report_name_change_never_invokes_model_and_repair_refreshes_only_its_batch(self):
        """仅改报告显示昵称 → 模型请求 0 次；正文修复只刷新受影响批次，其他缓存不失效。"""
        generate = self.analyzer.model_generate = Mock(return_value={"text": '{"summary":"合成"}'})
        account = self.source.account
        body = dict(account=account, user="g@chatroom", key="network", instruction="总结",
                    data=["材料"], approved=True, sourceId=self.activate()["sourceId"])
        from group_plus import analyze
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 1)
        # 仅修改报告展示昵称：缓存身份与别名无关 → 模型请求次数必须为 0。
        self.backend._scoped_identity()[2].member_alias_save(
            account, "g@chatroom", [{"id": "wxid_a", "reportName": "xt"}])
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 1)
        # 受影响批次（修复后的正文）→ 局部刷新一次；未受影响批次继续命中缓存。
        analyze(self.backend, dict(body, data=["修复后的正文材料"]))
        self.assertEqual(generate.call_count, 2)
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 2)

    def test_group_profiles_apply_manual_report_names(self):
        store = self.backend._scoped_identity()[2]
        account = self.source.account
        session = "g@chatroom"
        state = empty_profile_state()
        state["targetCount"] = 5
        with store.connect() as conn:
            conn.execute("INSERT OR REPLACE INTO profile_state_v1 VALUES (?,?,?,?,?,?)",
                         (account, session, "v1", "wxid_a", 0, json.dumps(state)))
        baseline = group_snapshots._profiles(store, (account, session), LOCAL_SOURCE_ID, "v1")
        self.assertIn("wxid_a", baseline)
        store.member_alias_save(account, session, [{"id": "wxid_a", "reportName": "xt"}])
        renamed = group_snapshots._profiles(store, (account, session), LOCAL_SOURCE_ID, "v1")
        self.assertNotIn("wxid_a", renamed)
        self.assertIn("xt", renamed)
        # The portrait payload itself is untouched — display-only override.
        self.assertEqual(renamed["xt"]["analyzedCount"], baseline["wxid_a"]["analyzedCount"])


if __name__ == "__main__":
    unittest.main()
