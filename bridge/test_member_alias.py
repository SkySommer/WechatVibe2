"""Manual member alias mapping: persistence, isolation, and report-name overrides."""
import json
import unittest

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
                        [{"id": "a", "reportName": "x" * 121}], [{"id": 7}]):
            with self.subTest(entries=entries):
                with self.assertRaises(ValueError):
                    store.member_alias_save(account, "g@chatroom", entries)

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
