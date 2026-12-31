"""leased_identity serves high-frequency consumers from the bounded lease; verified_identity stays fresh."""
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import wechat_source
from wechat_source import WeChatSource


class LeasedIdentityTests(unittest.TestCase):
    def source(self):
        source = WeChatSource(factory=lambda **_kwargs: None)
        source.live_account = True
        reader = SimpleNamespace(account="synthetic-account", workdir="C:/synthetic-owned-cache",
                                 messages_ready=True)
        source.db = reader
        calls = []
        source._db = lambda **_kwargs: (calls.append(True), reader)[1]
        return source, reader, calls

    def test_leased_identity_within_window_reuses_one_verification(self):
        source, reader, calls = self.source()
        with patch("wechat_source.time.monotonic", return_value=100.0):
            self.assertEqual(source.leased_identity(), (reader.account, Path(reader.workdir).resolve()))
            self.assertEqual(source.leased_identity(messages=True), (reader.account, Path(reader.workdir).resolve()))
        self.assertEqual(calls, [True])

    def test_leased_identity_after_window_requeries(self):
        source, reader, calls = self.source()
        clock = [100.0]
        with patch("wechat_source.time.monotonic", side_effect=lambda: clock[0]):
            self.assertEqual(source.leased_identity(), (reader.account, Path(reader.workdir).resolve()))
            clock[0] += wechat_source.IDENTITY_LEASE_SECONDS + .01
            self.assertEqual(source.leased_identity(), (reader.account, Path(reader.workdir).resolve()))
        self.assertEqual(calls, [True, True])

    def test_verified_identity_stays_fresh_for_every_call(self):
        source, reader, calls = self.source()
        with patch("wechat_source.time.monotonic", return_value=100.0):
            source.verified_identity()
            source.verified_identity(messages=True)
        self.assertEqual(calls, [True, True])

    def test_binding_capture_stays_fresh_while_checks_lease(self):
        source, reader, calls = self.source()
        with patch("wechat_source.time.monotonic", return_value=100.0):
            binding = source.capture_binding(messages=True)
            source.assert_binding(binding, messages=True)
        self.assertEqual(calls, [True, True])

    def test_reader_change_invalidates_the_lease(self):
        source, reader, calls = self.source()
        with patch("wechat_source.time.monotonic", return_value=100.0):
            source.capture_binding(messages=True)
        replacement = SimpleNamespace(account="other-account", workdir="C:/other", messages_ready=True)
        source.db = replacement
        source._db = lambda **_kwargs: (calls.append(True), replacement)[1]
        self.assertEqual(source.leased_identity(), (replacement.account, Path(replacement.workdir).resolve()))
        self.assertEqual(calls, [True, True])

    def test_failure_clears_the_lease(self):
        source, reader, calls = self.source()
        with patch("wechat_source.time.monotonic", return_value=100.0):
            self.assertEqual(source.leased_identity(), (reader.account, Path(reader.workdir).resolve()))
        source._db = lambda **_kwargs: (_ for _ in ()).throw(RuntimeError("synthetic failure"))
        expired = 100.0 + wechat_source.IDENTITY_LEASE_SECONDS + .01
        with patch("wechat_source.time.monotonic", return_value=expired):
            with self.assertRaises(RuntimeError):
                source.leased_identity()
        source._db = lambda **_kwargs: (calls.append(True), reader)[1]
        with patch("wechat_source.time.monotonic", return_value=expired + 1.0):
            self.assertEqual(source.leased_identity(), (reader.account, Path(reader.workdir).resolve()))
        self.assertEqual(calls, [True, True])


if __name__ == "__main__":
    unittest.main()
