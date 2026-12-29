"""Group culture background: storage, injection cache semantics, summary flow."""
import hashlib
import unittest
from unittest.mock import Mock, patch

import group_plus
import test_api_insights
from group_plus import analyze, summarize_background

LONG_SUMMARY = "这个群以「装唐」文化为核心：成员通过表演性的犯蠢与互怼建立情感纽带，攻击性不等于敌意，自我解构是最高精神内核。" * 2


class GroupBackgroundTests(unittest.TestCase):
    setUp = test_api_insights.ApiInsightTests.setUp
    activate = test_api_insights.ApiInsightTests.activate

    def test_store_roundtrip_and_validation(self):
        store = self.backend._scoped_identity()[2]
        account = self.source.account
        self.assertIsNone(store.group_background_get(account, "g@chatroom"))
        content = "# 何为唐\n\n生活既已如此，何不当个唐人？"
        saved = store.group_background_save(account, "g@chatroom", content)
        self.assertEqual(saved["content"], content)
        self.assertEqual(saved["digest"],
                         hashlib.sha256(content.encode("utf-8")).hexdigest())
        self.assertIsNone(saved["summary"])
        self.assertIsNone(store.group_background_get(account, "other@chatroom"))
        saved = store.group_background_save(account, "g@chatroom", content,
                                            summary="摘要", summary_digest="d" * 64)
        self.assertEqual((saved["summary"], saved["summaryDigest"]), ("摘要", "d" * 64))
        for bad in ("", "   ", None, 7, "x" * 60001):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    store.group_background_save(account, "g@chatroom", bad)

    def test_service_handlers_shape_and_scope(self):
        backend = self.backend
        account = self.source.account
        self.assertEqual(backend.group_background_get(
            {"account": account, "user": "g@chatroom"})["background"], None)
        saved = backend.group_background_save(
            {"account": account, "user": "g@chatroom", "content": "背景"})
        self.assertEqual(saved["background"]["content"], "背景")
        self.assertEqual(backend.group_background_get(
            {"account": account, "user": "g@chatroom"})["background"]["content"], "背景")
        for bad in ({"account": account}, {"account": account, "user": "g@chatroom", "extra": 1},
                    {"account": "other", "user": "g@chatroom"}):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    backend.group_background_get(bad)
        for bad in ({"account": account}, {"account": account, "user": "g@chatroom"},
                    {"account": account, "user": "g@chatroom", "content": "  "},
                    {"account": account, "user": "g@chatroom", "content": 7},
                    {"account": "other", "user": "g@chatroom", "content": "背景"}):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    backend.group_background_save(bad)

    def test_summary_injection_drives_cache_digest(self):
        """摘要注入参与缓存身份：摘要变更重跑批次，正文变更不动摘要级缓存。"""
        generate = self.analyzer.model_generate = Mock(return_value={"text": '{"summary":"合成"}'})
        account = self.source.account
        store = self.backend._scoped_identity()[2]
        body = dict(account=account, user="g@chatroom", key="network",
                    instruction="总结", data=["材料"], approved=True,
                    sourceId=self.activate()["sourceId"])
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 1)
        # 写入背景（含摘要）→ instruction 注入摘要 → 同批次重跑。
        store.group_background_save(account, "g@chatroom", "原文", summary="唐文化摘要", summary_digest="d" * 64)
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 2)
        self.assertIn("唐文化摘要", generate.call_args.args[4])
        self.assertIn("群聊背景知识", generate.call_args.args[4])
        # 未变更 → 命中缓存。
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 2)
        # 仅改正文、摘要不变 → 摘要级批次依旧命中（非深度键）。
        store.group_background_save(account, "g@chatroom", "新原文", summary="唐文化摘要", summary_digest="d" * 64)
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 2)
        # 摘要变更 → 重跑。
        store.group_background_save(account, "g@chatroom", "新原文", summary="唐文化摘要改", summary_digest="e" * 64)
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 3)

    def test_deep_keys_receive_full_content(self):
        with patch.object(group_plus, "DEEP_KEYS", ("network",)):
            self.analyzer.model_generate = Mock(return_value={"text": '{"summary":"合成"}'})
            account = self.source.account
            store = self.backend._scoped_identity()[2]
            store.group_background_save(account, "g@chatroom", "全文背景原文",
                                        summary="只有摘要", summary_digest="d" * 64)
            body = dict(account=account, user="g@chatroom", key="network",
                        instruction="总结", data=["材料"], approved=True,
                        sourceId=self.activate()["sourceId"])
            analyze(self.backend, body)
            instruction = self.analyzer.model_generate.call_args.args[4]
            self.assertIn("全文背景原文", instruction)
            self.assertNotIn("只有摘要", instruction)
            # 深度批次缓存身份跟随全文：正文改动即重跑。
            store.group_background_save(account, "g@chatroom", "改动后的全文背景")
            analyze(self.backend, body)
            self.assertEqual(self.analyzer.model_generate.call_count, 2)
            self.assertIn("改动后的全文背景", self.analyzer.model_generate.call_args.args[4])

    def test_member_tang_scores_use_deep_background_and_cache(self):
        generate = self.analyzer.model_generate = Mock(return_value={"text": '{"members":[]}'})
        account = self.source.account
        store = self.backend._scoped_identity()[2]
        store.group_background_save(account, "g@chatroom", "完整唐人文化",
                                    summary="简短摘要", summary_digest="d" * 64)
        body = dict(account=account, user="g@chatroom", key="tang-members-v1",
                    instruction="六维补评", data={"成员": []}, approved=True,
                    sourceId=self.activate()["sourceId"])
        analyze(self.backend, body)
        self.assertIn("完整唐人文化", generate.call_args.args[4])
        self.assertNotIn("简短摘要", generate.call_args.args[4])
        analyze(self.backend, body)
        self.assertEqual(generate.call_count, 1)
        with self.assertRaises(ValueError):
            analyze(self.backend, dict(body, tier="light"))

    def test_summarize_background_pipeline_and_validation(self):
        generate = self.analyzer.model_generate = Mock(return_value={"text": '{"summary":"%s"}' % LONG_SUMMARY})
        account = self.source.account
        self.activate()
        store = self.backend._scoped_identity()[2]
        store.group_background_save(account, "g@chatroom", "背景原文")
        saved = summarize_background(self.backend, account, "g@chatroom", "背景原文")
        self.assertEqual(saved["summary"], LONG_SUMMARY)
        self.assertEqual(saved["summaryDigest"],
                         hashlib.sha256(LONG_SUMMARY.encode("utf-8")).hexdigest())
        # 摘要批次自身不注入背景。
        self.assertNotIn("群聊背景知识", generate.call_args.args[4])
        self.assertIn("背景原文", generate.call_args.args[5])
        # 模型返回过短摘要 → 校验失败，内容与旧摘要保持不变（换原文避开缓存）。
        generate.return_value = {"text": '{"summary":"太短"}'}
        with self.assertRaises(ValueError):
            summarize_background(self.backend, account, "g@chatroom", "另一段背景原文")
        kept = store.group_background_get(account, "g@chatroom")
        self.assertEqual(kept["summary"], LONG_SUMMARY)
        self.assertEqual(kept["content"], "背景原文")

    def test_service_save_local_mode_reports_missing_model(self):
        account = self.source.account
        saved = self.backend.group_background_save(
            {"account": account, "user": "g@chatroom", "content": "背景"})
        self.assertEqual(saved["summaryError"], "未选择 API 模型，摘要未生成")
        self.assertIsNone(saved["background"]["summary"])
        # 未变更的重复保存不再报错（摘要缺失但内容一致）。
        again = self.backend.group_background_save(
            {"account": account, "user": "g@chatroom", "content": "背景"})
        self.assertIsNone(again["summaryError"])
        changed = self.backend.group_background_save(
            {"account": account, "user": "g@chatroom", "content": "背景改"})
        self.assertEqual(changed["summaryError"], "未选择 API 模型，摘要未生成")

    def test_service_save_api_mode_success_and_model_failure(self):
        account = self.source.account
        self.activate()
        self.analyzer.model_generate = Mock(return_value={"text": '{"summary":"%s"}' % LONG_SUMMARY})
        saved = self.backend.group_background_save(
            {"account": account, "user": "g@chatroom", "content": "背景原文"})
        self.assertIsNone(saved["summaryError"])
        self.assertEqual(saved["background"]["summary"], LONG_SUMMARY)
        # 内容未变更 + 模型失败 → 保留旧摘要，报错但不丢摘要。
        with patch.object(group_plus, "summarize_background", side_effect=RuntimeError("模型超时")):
            failed = self.backend.group_background_save(
                {"account": account, "user": "g@chatroom", "content": "背景原文"})
            self.assertEqual(failed["summaryError"], "模型超时")
            self.assertEqual(failed["background"]["summary"], LONG_SUMMARY)
            # 内容变更 + 模型失败 → 摘要清空，等待重试。
            changed = self.backend.group_background_save(
                {"account": account, "user": "g@chatroom", "content": "背景新原文"})
            self.assertEqual(changed["summaryError"], "模型超时")
            self.assertIsNone(changed["background"]["summary"])


if __name__ == "__main__":
    unittest.main()
