"""Offline synthetic data only. Even the installation gate namespace is temporary."""
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import model_bundle
import plus_migration as pm
from backend_contracts import empty_api_portrait
from api_portrait_statistics import empty_statistics
from profile_state import empty_state


def _protect(data):
    return b"synthetic-protector-" + data


def _unprotect(data):
    if not data.startswith(b"synthetic-protector-"):
        raise ValueError("wrong synthetic identity")
    return data[len(b"synthetic-protector-"):]


def _files(root):
    return {p.relative_to(root): (p.stat().st_mtime_ns, pm.digest(p))
            for p in root.rglob("*") if p.is_file()}


class MigrationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.app = root / "原版"
        self.client = self.app / "resources/client"
        self.source = self.client / ".local"
        self.target = root / "增强版"
        self.local = self.target / ".local"
        self.target.mkdir()
        (self.source / pm.DATA).mkdir(parents=True)
        runtime = self.source / pm.RUNTIME
        runtime.mkdir()
        for name, fn in (
            ("installation_gate.user_gate_home", lambda: root / "gates"),
            ("payload_crypto._dpapi_protect", _protect),
            ("payload_crypto._dpapi_unprotect", _unprotect),
            ("model_source._dpapi_protect", lambda text: _protect(text.encode())),
            ("model_source._dpapi_unprotect", lambda data: _unprotect(data).decode()),
            ("node_analysis.NodeAnalysis.analysis_version", lambda self: "current"),
            ("node_analysis.NodeAnalysis.portrait_version", lambda self: "classifier")
        ):
            mock = patch(name, fn)
            mock.start()
            self.addCleanup(mock.stop)
        self.account = "synthetic-user"
        self.name = pm.account_id(self.account)+".sqlite3"
        self.db = self.source / pm.DATA / self.name
        self.dest = self.local / pm.DATA / self.name
        self.key = runtime / pm.KEY_FILENAME
        self.store = pm.ResultStore(self.db, cipher=pm.PayloadCipher(self.key))
        self.api = pm.ModelSourceStore(runtime / pm.API).save_api(
            "responses", "https://example.test/v1", "synthetic-model", "not-a-real-key")
        self.store.register_api_source(self.account, self.api, "responses", "synthetic-model")
        with self.store.connect() as db:
            label = json.dumps({"labelSchema": pm.FINE_LABEL_SCHEMA})
            db.executemany("INSERT INTO results_v2 VALUES (?,?,?,1,'test',1,'sender','other',?,0,?)",
                           [(self.account, "abc", "1", label, "current"),
                            (self.account, "abc", "1", label, "legacy"),
                            (self.account, "abc", "2", label, "legacy")])
            db.execute("INSERT INTO api_insights_v1 VALUES (?, 'room@chatroom',?,'3',1,'shard',4,?)",
                       (self.account, pm.api_insight_scope(self.api), json.dumps({"id":"3", "status":"routine"})))
            db.execute("INSERT INTO profile_state_v1 VALUES (?, 'abc','current','abc',1,'{}')", (self.account,))
            db.execute("INSERT INTO api_portrait_v1 VALUES (?, 'room@chatroom',?,'room@chatroom',"
                       "NULL,NULL,'x','{}','[]',1,1,2,12,?,?)",
                       (self.account, pm.api_portrait_scope(self.api), self.store.cipher.dumps(empty_api_portrait()),
                        self.store.cipher.dumps({"portraitStatistics": empty_statistics("classifier")})))
            db.execute("INSERT INTO analysis_skips VALUES (?, 'abc','skip','current',2,'x',1,'long')",
                       (self.account,))
        (runtime / "account-pin.json").write_text("ignored")
        (runtime / "control-token.json").write_text("ignored")

    def migrate(self):
        return pm.migrate(self.app, self.target)

    def test_import_read_only_separate_backup_counts_and_model_identity(self):
        before = _files(self.app)
        message = self.migrate()
        self.assertEqual(before, _files(self.app))
        self.assertIn("2 个会话，已缓存消息 4 条，已分析消息 3 条", message)
        self.assertIn("个人及成员画像 1 份，群聊画像 1 份", message)
        self.assertIn("可复用 2 条消息分析和 2 份画像", message)
        backup = next((self.local / "plus-backups").iterdir()) / pm.DATA / self.name
        self.assertFalse(self.dest.samefile(self.db))
        self.assertFalse(self.dest.samefile(backup))
        self.assertEqual(pm.digest(backup), pm.digest(self.dest))
        config = pm.ModelSourceStore(self.local / pm.RUNTIME / pm.API)
        self.assertEqual(config.saved_selection()["selectedMode"], "local")
        self.assertEqual(config.profile_source_id(config.saved_selection()["profileId"]), self.api)
        self.assertNotIn("not-a-real-key", config.path.read_text())
        self.assertFalse((self.local / pm.RUNTIME / "account-pin.json").exists())
        self.assertFalse((self.local / pm.RUNTIME / "control-token.json").exists())
        store = pm.ResultStore(self.dest, cipher=pm.PayloadCipher(self.local / pm.RUNTIME / pm.KEY_FILENAME))
        with store.connect() as db:
            raw, = db.execute("SELECT portrait_json FROM api_portrait_v1").fetchone()
            self.assertEqual(store.cipher.loads(raw), empty_api_portrait())
            db.execute("DELETE FROM results_v2")
        with closing(sqlite3.connect(backup)) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM results_v2").fetchone(), (3,))
        self.assertEqual(before, _files(self.app))
        with self.assertRaises(pm.MigrationError):
            self.migrate()

    def test_wal_committed_rows_without_original_shm_mutation(self):
        # Create a detached synthetic snapshot with an uncheckpointed WAL.
        with self.store.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("INSERT INTO results_v2 VALUES (?, 'new','99',1,'x',1,'s','other','{}',0,'current')",
                       (self.account,))
            db.commit()
            raw = self.db.read_bytes()
            wal = Path(str(self.db)+"-wal").read_bytes()
        self.db.write_bytes(raw)
        Path(str(self.db)+"-wal").write_bytes(wal)
        before = _files(self.app)
        self.assertIn("3 个会话", self.migrate())
        self.assertEqual(before, _files(self.app))

    def test_account_and_model_conflicts(self):
        with self.store.connect() as db:
            db.execute("UPDATE api_source_meta_v1 SET model='different'")
        with self.assertRaisesRegex(pm.MigrationError, "API"):
            self.migrate()
        with self.store.connect() as db:
            db.execute("UPDATE api_source_meta_v1 SET model='synthetic-model'")
            db.execute("UPDATE results_v2 SET account='different'")
        with self.assertRaisesRegex(pm.MigrationError, "账号"):
            self.migrate()
        self.assertFalse(self.dest.exists())

    def test_wrong_user_and_missing_key(self):
        with patch("payload_crypto._dpapi_unprotect", side_effect=ValueError()):
            with self.assertRaises(pm.PayloadUnreadable):
                self.migrate()
        self.key.unlink()
        with self.assertRaises(pm.PayloadUnreadable):
            self.migrate()
        self.assertFalse(self.dest.exists())

    def test_corrupt_and_unsupported_schema(self):
        with self.store.connect() as db:
            db.execute("CREATE VIEW unexpected AS SELECT 1")
        with self.assertRaises(pm.MigrationError):
            self.migrate()
        self.db.write_bytes(b"broken")
        with self.assertRaises(sqlite3.Error):
            self.migrate()
        self.assertFalse(self.dest.exists())

    def test_gate_blocks_source_and_target(self):
        with subprocess.Popen([sys.executable, "-c", "import sys; sys.stdin.read()"],
                              stdin=subprocess.PIPE) as peer:
            try:
                for root in [self.client, self.target]:
                    gate = pm.InstallationGate(root)
                    gate.register(pid=peer.pid)
                    try:
                        with self.assertRaises(pm.InstallationBusy):
                            self.migrate()
                    finally:
                        gate.close()
            finally:
                peer.communicate(b"")
        self.assertFalse(self.dest.exists())

    def test_checkpoint_and_cursor_are_retained(self):
        batches = pm.BatchStateStore(self.store)
        scope = (self.account, "abc", "current", "abc")
        batches.seed(*scope, empty_state(), context=[])
        batches.move_cursor(*scope, (5, "message__message_0.db", 6), [{"text": "synthetic context"}])
        saved = batches.load(*scope)
        self.migrate()
        dest = pm.ResultStore(self.dest, cipher=pm.PayloadCipher(self.local / pm.RUNTIME / pm.KEY_FILENAME))
        self.assertEqual(pm.BatchStateStore(dest).load(*scope), saved)
        with dest.connect() as db:
            self.assertTrue(db.execute("SELECT context_json FROM batch_progress_v1").fetchone()[0].startswith("wv1:"))

    def test_legacy_profile_and_plaintext_rows_stay_compatible(self):
        runtime = self.source / pm.RUNTIME
        cfg = json.loads((runtime / pm.API).read_text())
        (runtime / pm.LEGACY).write_text(json.dumps({
            "version":1, "api":cfg["profiles"][0], "sourceId":self.api}))
        (runtime / pm.API).unlink()
        for file in pm.KEYS:
            (runtime / file).unlink(missing_ok=True)
        with self.store.connect() as db:
            db.execute("UPDATE api_portrait_v1 SET portrait_json=?, resume_json=NULL",
                       (json.dumps(empty_api_portrait()),))
        result = self.migrate()
        self.assertIn("可复用 2 条消息分析和 1 份画像", result)
        self.assertEqual(pm.ModelSourceStore(self.local / pm.RUNTIME / pm.API).profile_source_id(self.api), self.api)
        self.assertFalse((self.local / pm.RUNTIME / pm.KEY_FILENAME).exists())

    def test_classifier_evidence_and_suspended_results_are_not_ready(self):
        with self.store.connect() as db:
            db.execute("INSERT INTO analysis_cache_suspended_v1 VALUES (?,?)", (self.account,pm.LOCAL_SOURCE_ID))
            db.execute("UPDATE api_portrait_v1 SET resume_json=?", (self.store.cipher.dumps({
                "portraitStatistics": empty_statistics("previous-classifier")}),))
        self.assertIn("可复用 1 条消息分析和 0 份画像", self.migrate())
        self.assertFalse(pm._resume_matches({"portraitStatistics":empty_statistics("classifier"),
                                             "portraitEvidence":{"version":0}}, "classifier"))

    def test_tampered_encrypted_batch_fails_before_publication(self):
        batches = pm.BatchStateStore(self.store)
        batches.seed(self.account,"abc","current","abc",empty_state())
        with self.store.connect() as db:
            db.execute("UPDATE batch_progress_v1 SET context_json='wv1:broken'")
        with self.assertRaises(pm.PayloadUnreadable):
            self.migrate()
        self.assertFalse(self.dest.exists())

    def test_rollback_and_no_overwrite(self):
        link = os.link
        def fail(src,dst):
            if Path(dst) == self.dest:
                raise PermissionError("synthetic")
            link(src,dst)
        with patch("os.link",side_effect=fail):
            with self.assertRaises(PermissionError):
                self.migrate()
        self.assertFalse(self.dest.exists())
        self.assertFalse((self.local / pm.RUNTIME / pm.KEY_FILENAME).exists())
        self.assertTrue(any((self.local / "plus-backups").rglob(self.name)))
        self.dest.parent.mkdir(exist_ok=True)
        self.dest.write_bytes(b"existing")
        with self.assertRaises(pm.MigrationError):
            self.migrate()
        self.assertEqual(self.dest.read_bytes(), b"existing")

    def test_registry_and_changed_source_rejected(self):
        path = self.source / pm.DATA / "accounts.json"
        path.write_text(json.dumps({"version":1,"accounts":[{"account":self.account,"accountId":"x"}]}))
        with self.assertRaisesRegex(pm.MigrationError,"账号索引"):
            self.migrate()
        path.unlink()
        with patch.object(pm, "_model", side_effect=lambda *_args: self.db.touch()):
            with self.assertRaisesRegex(pm.MigrationError,"发生变化"):
                self.migrate()
        self.assertFalse(self.dest.exists())

    def test_selected_folder_cannot_alias_destination_or_include_links(self):
        with self.assertRaises(pm.MigrationError):
            pm.migrate(self.app,self.client)
        if os.name != "nt":
            alias = self.target.parent / "alias"
            alias.symlink_to(self.app,target_is_directory=True)
            with self.assertRaises(OSError):
                pm.migrate(alias,self.target)

    def test_pinned_bundle_only(self):
        bundle = self.client / ".models/laya"
        bundle.mkdir(parents=True)
        (bundle / "model.onnx").write_bytes(b"fixture")
        (bundle / "ignored.exe").write_bytes(b"ignored")
        manifest = self.app / "manifest.json"
        manifest.write_text(json.dumps({"schema":1,"files":{"model.onnx":{
            "sha256":hashlib.sha256(b"fixture").hexdigest(),"bytes":7}}}))
        with patch.object(model_bundle,"MANIFEST",manifest):
            self.assertIn("已复制并校验", self.migrate())
        self.assertEqual((self.local / "models/laya/model.onnx").read_bytes(), b"fixture")
        self.assertFalse((self.local / "models/laya/ignored.exe").exists())


if __name__ == "__main__":
    unittest.main()
