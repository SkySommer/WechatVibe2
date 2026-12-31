"""Lone UTF-16 surrogates from UI-side slicing must never reach the worker stdin or digests."""
import json
import unittest
from unittest.mock import Mock, patch

import test_api_insights
from group_plus import analyze, model_safe, parse_model_json
from node_analysis import ModelWorkerError, fix_surrogates


class FixSurrogatesTests(unittest.TestCase):
    def test_proper_pairs_and_plain_text_pass_through(self):
        emoji = json.loads('"\\ud83d\\ude00"')  # 😀 as one code point
        self.assertEqual(fix_surrogates(emoji), emoji)
        self.assertEqual(fix_surrogates("普通中文 text"), "普通中文 text")
        self.assertEqual(fix_surrogates(42), 42)
        self.assertIsNone(fix_surrogates(None))

    def test_lone_surrogate_is_replaced_with_replacement_character(self):
        lone = json.loads('"\\ud83d"')  # high surrogate without its pair
        fixed = fix_surrogates("前缀" + lone + "后缀")
        self.assertEqual(fixed, "前缀\ufffd后缀")
        fixed.encode("utf-8")  # must now be encodable

    def test_low_surrogate_alone_is_replaced(self):
        lone = json.loads('"\\ude00"')
        self.assertEqual(fix_surrogates(lone), "\ufffd")

    def test_nested_payload_is_cleaned_and_valid_json_round_trips(self):
        lone = json.loads('"\\ud83d"')
        payload = {"cmd": "model:generate", "prompt": {"消息": [{"编号": 1, "内容": "聊天" + lone}]},
                   "flags": [True, lone, 7]}
        cleaned = fix_surrogates(payload)
        json.dumps(cleaned, ensure_ascii=False).encode("utf-8")  # the failing encode
        self.assertEqual(cleaned["prompt"]["消息"][0]["内容"], "聊天\ufffd")
        self.assertEqual(cleaned["flags"][1], "\ufffd")

    def test_ascii_fast_path_keeps_objects_untouched(self):
        payload = {"a": "plain", "b": ["x", 1, {"c": True}]}
        self.assertEqual(fix_surrogates(payload), payload)


class ModelSafeTests(unittest.TestCase):
    def test_quotes_and_backslashes_become_fullwidth_lookalikes(self):
        cleaned = model_safe({"内容": '他说"吃饭"{C:\\Users\\test}', "编号": 1, "情绪": "正面"})
        self.assertEqual(cleaned["内容"], "他说＂吃饭＂{C:＼Users＼test}")
        self.assertEqual(cleaned["编号"], 1)
        json.dumps(cleaned, ensure_ascii=False)  # trivially encodable

    def test_model_output_with_echoed_quotes_now_parses(self):
        # The failing real batch: summary echoed raw quotes from chat text.
        raw = '{"topics":[{"name":"其他","ids":[1]}],"events":[{"title":"t","summary":"一句\\"很好\\"收尾","ids":[2]}]}'
        broken = raw.replace('\\"', '"')  # simulate unescaped echo
        with self.assertRaises(json.JSONDecodeError):
            json.loads(broken)
        material = {"样本": ["一句\"很好\"收尾"]}
        prompt = json.dumps(model_safe(material), ensure_ascii=False)
        self.assertNotIn('"很好"', prompt)  # the model can no longer echo raw-quoted phrases
        self.assertIn("＂很好＂", prompt)

    def test_keys_and_numbers_untouched(self):
        cleaned = model_safe({"a\"b": 1, "list": [2, None, True]})
        self.assertEqual(cleaned, {"a\"b": 1, "list": [2, None, True]})


class ParseModelJsonRepairTests(unittest.TestCase):
    def test_real_world_unescaped_quote_summary_is_repaired(self):
        # The reported failure: summary quoting chat phrases with raw '"'.
        broken = ('{"topics":[{"name":"消费与购物","ids":[3,4]}],"events":[{"title":"漂亮饭",'
                  '"summary":"成员1在万象城吃了一个"很恶心"的漂亮饭并决定下周结伴。",'
                  '"ids":[83,84],"quote":83}]}')
        result = parse_model_json(broken)
        self.assertEqual(result["topics"][0]["name"], "消费与购物")
        self.assertIn('"很恶心"', result["events"][0]["summary"])

    def test_proper_json_is_not_touched_by_repair(self):
        good = '{"topics":[{"name":"日常","ids":[1,2]}],"events":[]}'
        self.assertEqual(parse_model_json(good)["topics"][0]["ids"], [1, 2])

    def test_truly_truncated_output_still_raises_with_tail(self):
        raw = '{"topics":[{"name":"其他","ids":[' + ",".join(str(i) for i in range(1, 150)) + ",1"
        with self.assertRaises(ValueError) as caught:
            parse_model_json(raw)
        self.assertIn("尾部", str(caught.exception))
        self.assertIn("共", str(caught.exception))

    def test_repair_keeps_nested_escapes_intact(self):
        broken = r'{"topics":[],"note":"路径 C:\\Users 与引号"混用","ok":true}'
        result = parse_model_json(broken)
        self.assertTrue(result["ok"])


class TransientRetryTests(unittest.TestCase):
    setUp = test_api_insights.ApiInsightTests.setUp
    activate = test_api_insights.ApiInsightTests.activate

    def body(self):
        return dict(account=self.source.account, user="g@chatroom", key="network",
                    instruction="总结", data=["x"], approved=True,
                    sourceId=self.activate()["sourceId"])

    def test_transient_provider_error_retries_then_succeeds(self):
        generate = self.analyzer.model_generate = Mock(side_effect=[
            ModelWorkerError("provider-error", "服务返回 HTTP 502"),
            ModelWorkerError("rate-limit", "服务返回 HTTP 429"),
            {"text": '{"summary":"合成"}'}])
        with patch("group_plus.time.sleep") as slept:
            self.assertEqual(analyze(self.backend, self.body()), {"summary": "合成"})
        self.assertEqual(generate.call_count, 3)
        self.assertEqual(slept.call_count, 2)

    def test_persistent_transient_error_raises_with_provider_cause(self):
        self.analyzer.model_generate = Mock(side_effect=ModelWorkerError(
            "provider-error", "服务返回 HTTP 400"))
        with patch("group_plus.time.sleep"):
            with self.assertRaises(RuntimeError) as caught:
                analyze(self.backend, self.body())
        self.assertIn("HTTP 400", str(caught.exception))

    def test_identity_changes_raise_through_without_retry(self):
        generate = self.analyzer.model_generate = Mock(side_effect=RuntimeError("model-source-changed"))
        with patch("group_plus.time.sleep") as slept:
            with self.assertRaises(RuntimeError):
                analyze(self.backend, self.body())
        self.assertEqual(generate.call_count, 1)
        slept.assert_not_called()


if __name__ == "__main__":
    unittest.main()
