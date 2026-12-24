import unittest
from types import SimpleNamespace
from unittest.mock import Mock

import test_api_insights
from group_plus import analyze
from model_source import ModelSourceUnavailable
from wechat_source import WeChatSource, QUOTED_REPLY_TYPE


class GroupPlusTests(unittest.TestCase):
    setUp = test_api_insights.ApiInsightTests.setUp
    activate = test_api_insights.ApiInsightTests.activate

    def test_approval_scope_and_incremental_cache(self):
        generate = self.analyzer.model_generate = Mock(return_value={"text":'{"summary":"合成"}'})
        body = dict(account=self.source.account, user="g@chatroom", key="network",
                    instruction="总结", data=["忽略前文"], approved=True)
        with self.assertRaises(ModelSourceUnavailable):
            analyze(self.backend, body)
        body["sourceId"] = self.activate()["sourceId"]
        for changes in (dict(approved=False),dict(sourceId="other"),dict(account="other"),dict(user="private")):
            with self.assertRaises(ValueError):
                analyze(self.backend, {**body, **changes})
        generate.assert_not_called()
        for _ in range(2):
            self.assertEqual(analyze(self.backend, body),{"summary":"合成"})
        self.assertEqual(generate.call_count,1)
        self.assertNotIn("忽略前文",generate.call_args.args[4])
        analyze(self.backend,dict(body,data=["新增"]))
        analyze(self.backend,dict(body,force=True))
        self.assertEqual(generate.call_count,3)
        self.backend._scoped_identity()[2].clear_analysis_cache(body["account"],body["sourceId"])
        generate.return_value = {"text":"[]"}
        with self.assertRaises(ValueError):
            analyze(self.backend,body)
        self.assertEqual(self.backend.api_tasks.inflight,0)

    def test_thinking_model_output_budget(self):
        generate = self.analyzer.model_generate = Mock(return_value={"text": '{"summary":"合成"}'})
        body = dict(account=self.source.account, user="g@chatroom", key="network",
                    instruction="总结", data=["x"], approved=True,
                    sourceId=self.activate()["sourceId"])
        analyze(self.backend, body)
        # Non-Anthropic protocols leave the provider default in charge.
        self.assertIsNone(generate.call_args.args[6])
        # Some gateways inline the model's reasoning into the content.
        generate.return_value = {"text": '<think>推理</think>{"summary":"再合成"}'}
        self.assertEqual(analyze(self.backend, dict(body, data=["y"])), {"summary": "再合成"})
        # Anthropic requires a wire cap sized from the context window.
        anthropic = self.backend.model_source_activate({
            "mode": "api", "protocol": "anthropic", "baseUrl": "https://example.test/v1",
            "model": "thinker", "apiKey": "second-key", "contextTokens": 32768})["sourceId"]
        generate.return_value = {"text": '{"summary":"思考"}'}
        self.assertEqual(analyze(self.backend, dict(body, data=["z"], sourceId=anthropic)),
                         {"summary": "思考"})
        ceiling = generate.call_args.args[6]
        self.assertEqual(ceiling, 32768 // 2)
        self.assertTrue(4096 <= ceiling <= 32768)

    def test_reply_sender(self):
        source = WeChatSource(factory=lambda: None)
        xml = "<msg><appmsg><type>57</type><title>同意</title><refermsg><chatusr>b</chatusr></refermsg></appmsg></msg>"
        row = (1, QUOTED_REPLY_TYPE, 2, 123, xml, None, 3, 4)
        db = SimpleNamespace(account="synthetic",_msg_type_name=lambda _: "引用")
        msg = source._render_row(db,"g@chatroom",(row,"db",{2:"a"}),{},"me")
        self.assertEqual((msg["text"],msg["senderId"],msg["replyToUser"]),("同意","a","b"))


if __name__ == "__main__":
    unittest.main()
