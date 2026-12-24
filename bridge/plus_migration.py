"""Offline first-run import. Never open a source database with SQLite, even in ro mode:
a read-only WAL connection may still create or modify the source shared-memory file.
"""
from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
import uuid
from contextlib import ExitStack, closing, suppress
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import psutil
from account_store import ACCOUNT_ID, AccountStore, _safe_account, account_id
from api_portrait_ledger import ApiPortraitLedger
from api_portrait_statistics import valid_statistics
from backend_contracts import LOCAL_SOURCE_ID, valid_api_portrait
from batch_state import BATCH_VERSION, BatchStateStore
from conversation_selection import _ensure_tables
from installation_gate import InstallationBusy, InstallationGate
from message_contracts import FINE_LABEL_SCHEMA, api_insight_scope, normalize_api_insight
from model_bundle import ModelBundleError, pinned_files, validate_model_dir
from model_source import ModelSourceStore, ModelSourceUnavailable, _source_fingerprint
from node_analysis import NodeAnalysis
from payload_crypto import KEY_FILENAME, PayloadCipher, PayloadUnreadable
from payload_recovery import _copy_file, _snapshot, digest
from portrait_contracts import (api_portrait_scope, valid_portrait_evidence,
                                portrait_synthesis_fingerprint)
from process_lock import checked_path
from result_store import ResultStore

DATA = Path("real-client-data")
RUNTIME = Path("real-client-runtime")
API = "api-model-source.json"
LEGACY = "model-source.json"
KEYS = (KEY_FILENAME, "analysis-key.backup.bin", "payload-format.json")
PAYLOADS = {
    "progress_v1": ("context_json",),
    "batch_progress_v1": ("context_json",),
    "api_portrait_v1": ("portrait_json", "resume_json"),
    "api_guidance_v1": ("payload_json",),
    "group_plus_v1": ("payload",),
}


class MigrationError(Exception):
    """Only fixed, non-sensitive error text may be shown in the desktop dialog."""


def _file(path):
    checked_path(path)
    if not path.exists():
        return False
    if not path.is_file() or path.stat().st_nlink != 1:
        raise MigrationError("存在非普通文件或共享硬链接，已停止迁移。")
    return True


def _roots(selected, target):
    if not selected.is_absolute() or not target.is_absolute() or ".." in selected.parts:
        raise MigrationError("请选择原版程序的完整安装目录。")
    client = checked_path(selected / "resources" / "client")
    if not client.is_dir():
        client = checked_path(selected)
    target = checked_path(target).resolve(strict=True)
    if not checked_path(client / ".local" / DATA).is_dir():
        raise MigrationError("找不到原版分析缓存，请选择含 resources/client 的原版程序目录。")
    client = client.resolve(strict=True)
    if client.is_relative_to(target) or target.is_relative_to(client):
        raise MigrationError("原版和增强版必须安装在相互独立的目录。")
    return client, target


def _check_closed(source):
    # Older releases may predate installation gates. Also check for a running
    # packaged executable or an old bridge/launcher with this exact path.
    if os.name != "nt":
        return
    app = source.parents[1] if source.parts[-2:] == ("resources", "client") else source
    scripts = {source / "bridge" / "chat_server.py", source / "scripts" / "start-real-client.py",
               source / "bridge" / "analysis_server.ts", source / "scripts" / "desktop-main.cjs"}
    for proc in psutil.process_iter(["exe", "cmdline"]):
        if proc.pid == os.getpid():
            continue
        exe = proc.info["exe"]
        if ((exe and (Path(exe).is_relative_to(source) or Path(exe).parent == app)) or
                any(Path(arg) in scripts for arg in proc.info["cmdline"] or [])):
            raise MigrationError("请先完全退出原版程序及其后台服务。")


def _copy(source, dest):
    if not _file(source):
        raise MigrationError("文件缺失或迁移期间已变化。")
    dest.parent.mkdir(parents=True, exist_ok=True)
    stamp = source.stat()
    _copy_file(source, dest)
    if (stamp.st_size, stamp.st_mtime_ns) != (dest.stat().st_size, source.stat().st_mtime_ns):
        raise MigrationError("迁移期间原文件发生变化，请退出原版再试。")


def _schema(path):
    # Ask the installed adapters for their schema; never run migrations on the source.
    store = ResultStore(path)
    BatchStateStore(store)
    ApiPortraitLedger(store)
    with store.connect() as db:
        _ensure_tables(db)
        return {name: _columns(db, name) for name, in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table'")}


def _columns(db, name):
    return {r[1]: (r[2], r[5]) for r in db.execute(f'PRAGMA table_info("{name}")')}


def _validate(db, expected, filename, cipher, profiles):
    db.execute("PRAGMA trusted_schema=OFF")
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or db.execute(
            "PRAGMA foreign_key_check").fetchone():
        raise MigrationError("分析库完整性校验失败，未导入。")
    optional = {"api_portrait_v1": {"resume_json"}, "batch_progress_v1": {"complete", "legacy_max_rowid"},
                "batch_coverage_v1": {"score", "mood_json"}, "api_portrait_ledger_meta_v1": {"state_hash"},
                "conversation_selection_v1": {"requested"}}
    tables = set()
    account = None
    for kind, name, sql in db.execute("SELECT type,name,sql FROM sqlite_master WHERE type!='index'"):
        if kind != "table" or name not in expected or not sql.upper().startswith("CREATE TABLE"):
            raise MigrationError("分析库含未知表、视图或触发器，无法安全导入。")
        fields = _columns(db, name)
        if (set(expected[name]) - fields.keys() - optional.get(name, set()) or
                not fields.items() <= expected[name].items()):
            raise MigrationError("分析库字段与当前版本不兼容。")
        tables.add(name)
        for value, in db.execute(f'SELECT DISTINCT account FROM "{name}" LIMIT 2'):
            if not _safe_account(value) or account_id(value) != filename:
                raise MigrationError("分析库账号与文件标识不一致。")
            account = value
        for col in PAYLOADS.get(name, ()):
            if col in fields:
                for raw, in db.execute(f'SELECT {col} FROM "{name}" WHERE {col} IS NOT NULL'):
                    cipher.loads(raw)
    if not tables:
        raise MigrationError("分析数据库为空或不兼容。")
    if "api_source_meta_v1" in tables:
        for sid, protocol, model in db.execute("SELECT source_id,protocol,model FROM api_source_meta_v1"):
            if sid in profiles and profiles[sid] != (protocol, model):
                raise MigrationError("API 来源标识与协议或模型名称不一致。")
    return account, tables


def _insight(raw, message_id):
    try:
        return int(normalize_api_insight(json.loads(raw))["id"] == message_id)
    except (ValueError, TypeError, KeyError):
        return 0


def _label(raw):
    try:
        return int(json.loads(raw).get("labelSchema") == FINE_LABEL_SCHEMA)
    except (ValueError, TypeError, AttributeError):
        return 0


def _resume_matches(resume, classifier):
    if not isinstance(resume, dict) or not classifier:
        return False
    if not valid_statistics(resume.get("portraitStatistics"), classifier,
                            allow_historical_pending=resume.get("portraitLedgerVersion") == 1):
        return False
    evidence = resume.get("portraitEvidence")
    if "portraitEvidence" in resume and not valid_portrait_evidence(evidence):
        return False
    return ("synthesisFingerprint" not in resume or
            (evidence is not None and resume["synthesisFingerprint"] == portrait_synthesis_fingerprint(evidence)))


def _counts(db, tables, profiles, version, classifier, cipher):
    """Deduplicate identifiers across local/API generations and overlapping member batches."""
    sessions = set()
    for name in tables:
        if "session" in _columns(db, name):
            sessions.update(s for s, in db.execute(f'SELECT DISTINCT session FROM "{name}"'))
    available = set(profiles)
    if "analysis_cache_suspended_v1" in tables:
        suspended = {s for s, in db.execute("SELECT source_id FROM analysis_cache_suspended_v1")}
        available -= suspended
        if LOCAL_SOURCE_ID in suspended:
            version = None
    insight = {api_insight_scope(s) for s in available}
    portrait = {api_portrait_scope(s) for s in available}
    db.create_function("current_label", 1, _label)
    db.create_function("valid_insight", 2, _insight)
    db.create_function("insight_ok", 1, lambda s: int(s in insight))
    db.create_function("portrait_ok", 1, lambda s: int(s in portrait))
    selectors = {
        "results_v2": ("id", "1", "version=:version AND current_label(result)"),
        "fine_results_v1": ("id", "1", "version=:version AND current_label(result)"),
        "analysis_skips": ("id", "0", "0"),
        "fine_skips_v1": ("id", "0", "0"),
        "batch_coverage_v1": ("message_id", "counted", "base_version=:version AND batch_version=:batch"),
        "api_insights_v1": ("id", "1", "insight_ok(source_id) AND valid_insight(result,id)"),
        "api_portrait_ledger_rows_v1": ("message_id", "1", "portrait_ok(source_id) AND classifier_version=:classifier")
    }
    parts = [f"SELECT session,{col} AS mid,{done} AS done,({ok}) AND {done} AS usable FROM {tbl}"
             for tbl, (col, done, ok) in selectors.items() if tbl in tables]
    cached = analyzed = reuse = 0
    if parts:
        union = " UNION ALL ".join(parts)
        cached, analyzed, reuse = db.execute(
            "SELECT COUNT(*),TOTAL(done),TOTAL(usable) FROM "
            f"(SELECT MAX(done) done, MAX(usable) usable FROM ({union}) GROUP BY session,mid)",
            {"version": version, "batch": BATCH_VERSION, "classifier": classifier}).fetchone()
    portraits = {}
    for table, valid, where in (
        ("profile_state_v1", "version=:version", "cursor>0"),
        ("batch_progress_v1", "base_version=:version AND batch_version=:batch", "cursor_seq IS NOT NULL"),
    ):
        if table in tables:
            for session, subject, ok in db.execute(
                    f"SELECT session,subject,{valid} FROM {table} WHERE {where}",
                    {"version": version, "batch": BATCH_VERSION}):
                key = (session, subject or session)
                portraits[key] = bool(ok or portraits.get(key))
    if "api_portrait_v1" in tables:
        table = "api_portrait_v1"
        resume_col = "resume_json" if "resume_json" in _columns(db, table) else "NULL"
        for session, subject, sid, raw, saved in db.execute(
                f"SELECT session,subject,source_id,portrait_json,{resume_col} FROM api_portrait_v1 "
                "WHERE complete=1 AND processed>0"):
            key = (session, subject or session)
            usable = (sid in portrait and valid_api_portrait(cipher.loads(raw)) and
                      _resume_matches(cipher.loads(saved), classifier))
            portraits[key] = bool(usable or portraits.get(key))
    groups = sum(s.endswith("@chatroom") and s == t for s, t in portraits)
    return [len(sessions), cached, int(analyzed), len(portraits)-groups, groups,
            int(reuse), sum(portraits.values())]


def _settings(source, backup, stage):
    origin = source / RUNTIME
    runtime = stage / RUNTIME
    runtime.mkdir(parents=True)
    for name in KEYS:
        path = origin / name
        if _file(path):
            if path.stat().st_size > 16384:
                raise MigrationError("分析密钥或保护标记格式异常。")
            _copy(path, backup / RUNTIME / name)
            _copy(backup / RUNTIME / name, runtime / name)
    key = runtime / KEY_FILENAME
    cipher = PayloadCipher()
    if key.exists():
        # Authenticated payload checks need the same DPAPI account. The in-memory
        # instance avoids a file lock and DPAPI operation for every stored row.
        active = PayloadCipher(key)._read_key()
        spare = runtime / KEYS[1]
        if spare.exists() and PayloadCipher(spare)._read_key() != active:
            raise PayloadUnreadable()
        PayloadCipher._ensure_marker(runtime / KEYS[2])
        cipher = PayloadCipher(key=active)
    elif any((runtime / name).exists() for name in KEYS):
        raise PayloadUnreadable()
    config = origin / API if _file(origin / API) else origin / LEGACY
    profiles = {}
    if _file(config):
        if config.stat().st_size > 4*1024*1024:
            raise MigrationError("模型档案文件过大，无法安全导入。")
        settings = ModelSourceStore(origin / API, legacy_path=origin / LEGACY, root=source)
        saved = settings._read()
        if saved:
            fingerprints = {sid: fingerprint for fingerprint, sid in settings._source_ids(saved).items()}
            for item in saved["profiles"]:
                if item["encryptedKey"]:
                    settings._decrypted_key(item["encryptedKey"])
                sid = settings.profile_source_id(item["id"])
                signature = _source_fingerprint(item["protocol"], item["baseUrl"], item["model"])
                if fingerprints.setdefault(sid, signature) != signature:
                    raise MigrationError("模型来源与接口配置不匹配。")
                pair = (item["protocol"], item["model"])
                if sid in profiles and profiles[sid] != pair:
                    raise MigrationError("模型来源映射冲突。")
                profiles[sid] = pair
            _copy(config, backup / RUNTIME / config.name)
            # Keep only validated fields and protected credentials, never enable a remote model.
            output = ModelSourceStore(runtime / API, root=stage)
            output._write_document(saved["profiles"], saved["sourceId"], "local",
                                   settings._source_ids(saved), saved["assistantProfileId"])
            if any(output.profile_source_id(item["id"]) != settings.profile_source_id(item["id"])
                   for item in saved["profiles"]):
                raise MigrationError("模型来源标识校验失败。")
    return cipher, profiles


def _model(source, target, stage):
    relative = Path("models/laya")
    if any(checked_path(p).exists() for p in [target / ".models/laya", target / ".local" / relative,
                                             target / ".local" / RUNTIME / "local-model-source.json"]):
        return "保留增强版现有模型设置。"
    for directory in (source / ".local" / relative, source / ".models/laya"):
        if not checked_path(directory).is_dir():
            continue
        if not all(_file(directory / name) for name in pinned_files()):
            continue
        try:
            validate_model_dir(directory)
        except ModelBundleError:
            continue
        for name in pinned_files():
            _copy(directory / name, stage / relative / name)
        validate_model_dir(stage / relative)
        return "已复制并校验本地 Laya 模型。"
    return "未找到匹配的本地模型，继续本地分析前请在原设置中安装。"


def _empty(local):
    data = checked_path(local / DATA)
    if (data.exists() and any(data.iterdir())) or any(
            checked_path(local / RUNTIME / name).exists() for name in (*KEYS, API, LEGACY)):
        raise MigrationError("增强版已有分析数据、密钥或模型配置，为防覆盖已停止。")


def _publish(stage, local):
    # Each staged file is a separate copy from the backup. Publishing a complete
    # file via link is atomic, cannot overwrite and uses the same mechanism as
    # the upstream key store. Publish the account data only after its protected key.
    _empty(local)
    created, directories = [], []
    try:
        for root in (RUNTIME, Path("models"), DATA):
            for src in (stage / root).rglob("*"):
                if not src.is_file():
                    continue
                dst = checked_path(local / src.relative_to(stage))
                for directory in reversed(dst.parents):
                    if directory.is_relative_to(local) and not directory.exists():
                        checked_path(directory).mkdir()
                        directories.append(directory)
                checked_path(dst)
                os.link(src, dst)
                created.append((src, dst))
    except BaseException:
        failed = False
        for src, dst in reversed(created):
            try:
                if dst.exists() and dst.samefile(src):
                    dst.unlink()
            except OSError:
                failed = True
        for directory in reversed(directories):
            with suppress(OSError):
                directory.rmdir()  # Only remove a newly created, still-empty directory.
        if failed:
            raise MigrationError("迁移中断，有文件被占用，无法完整回滚。请保留备份并检查增强版数据目录。")
        raise


def _inventory(data):
    files = {}
    for db in checked_path(data).glob("*.sqlite3"):
        if not ACCOUNT_ID.fullmatch(db.stem):
            continue
        for path in (db, Path(str(db)+"-wal"), Path(str(db)+"-journal")):
            if _file(path):
                stamp = path.stat()
                files[path] = (stamp.st_ino, stamp.st_size, stamp.st_mtime_ns)
    return files


def _registry(data):
    # Do not resolve old workdirs, since a path in a legacy index can be remote.
    path = data / "accounts.json"
    if not _file(path):
        return {}
    if path.stat().st_size > 8*1024*1024:
        raise MigrationError("账号索引过大。")
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or raw.get("version") != 1 or not isinstance(raw.get("accounts"), list):
        raise MigrationError("账号索引格式无效。")
    records = {}
    for record in raw["accounts"]:
        account = record.get("account") if isinstance(record, dict) else None
        if not _safe_account(account) or account_id(account) != record.get("accountId"):
            raise MigrationError("账号索引与账号标识不一致。")
        records[account] = {key: record[key] for key in ("nickname", "wechatId")
                            if isinstance(record.get(key), str)}
    return records


def _import(source, target):
    local = checked_path(target / ".local")
    _empty(local)
    origin = source / ".local"
    inventory = _inventory(origin / DATA)
    files = sorted(p for p in inventory if p.suffix == ".sqlite3")
    registry = _registry(origin / DATA)
    if not files:
        raise MigrationError("未发现可兼容的账号分析数据库。")
    backup = checked_path(local / "plus-backups" / uuid.uuid4().hex)
    backup.mkdir(parents=True)
    totals = [0] * 7
    with tempfile.TemporaryDirectory(dir=local, prefix="plus-stage-", ignore_cleanup_errors=True) as tmp:
        work = Path(tmp)
        stage = work / "install"
        schema = _schema(work / "schema.sqlite3")
        cipher, profiles = _settings(origin, backup, stage)
        analyzer = NodeAnalysis()
        try:
            version, classifier = analyzer.analysis_version(), analyzer.portrait_version()
        except (OSError, RuntimeError, ValueError):
            version = classifier = None
        records = {}
        store = AccountStore(stage / DATA)
        (backup / DATA).mkdir()
        for path in files:
            if _file(Path(str(path)+"-journal")):
                raise MigrationError("原库存在未清理的回滚日志，请先用原版正常打开并退出。")
            # Work only on a private DB+WAL copy. SQLite reconstructs its own SHM.
            clone = work / path.name
            _copy(path, clone)
            wal = Path(str(path)+"-wal")
            if _file(wal):
                _copy(wal, Path(str(clone)+"-wal"))
            snapshot = backup / DATA / path.name
            _snapshot(clone, snapshot)
            with closing(sqlite3.connect(snapshot.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
                account, tables = _validate(db, schema, path.stem, cipher, profiles)
                if not account:
                    continue
                counts = _counts(db, tables, profiles, version, classifier, cipher)
                totals = [a+b for a,b in zip(totals, counts)]
            dest = stage / DATA / path.name
            _copy(snapshot, dest)
            if digest(dest) != digest(snapshot):
                raise MigrationError("分析库副本校验失败。")
            records[path.stem] = {"accountId": path.stem, "account": account,
                                  "workdir": str(store._workdir(account)),
                                  "wechatId": store._upstream_wxid(account), "nickname": "",
                                  **registry.get(account, {})}
        if not records:
            raise MigrationError("分析库中没有可以核验的账号数据。")
        store._write_registry(records)
        model_note = _model(source, target, stage)
        _check_closed(source)
        if inventory != _inventory(origin / DATA):
            raise MigrationError("迁移过程中原库发生变化，未导入。请确认原版已完全退出。")
        _publish(stage, local)
    sessions, cached, analyzed, people, groups, ready, portraits = totals
    return (f"成功迁移 {sessions} 个会话，已缓存消息 {cached} 条，已分析消息 {analyzed} 条。"
            f"\n已有个人及成员画像 {people} 份，群聊画像 {groups} 份。"
            f"\n按消息标识去重，缓存统计仅含分析索引，不复制微信原文库。"
            f"\n账号验证通过并选择对应模型后，按版本可复用 {ready} 条消息分析和 {portraits} 份画像。"
            f"\n其余 {analyzed-ready} 条分析及 {people+groups-portraits} 份画像因版本、证据、模型来源不匹配"
            "或缓存暂停，需核对设置或重新分析。未完成部分按原游标续算。"
            + ("\n无法确认本地分析版本，相关结果暂未计入可复用数量。" if not version else "")
            + "\n" + model_note + " 默认使用本地模型。"
            + f"\n独立备份位于 .local/plus-backups/{backup.name}，请妥善保管。")


def migrate(selected, target):
    source, target = _roots(Path(selected), Path(target))
    with ExitStack() as stack:
        for root, parent in [(source, None), (target, os.getppid())]:
            gate = InstallationGate(root)
            token = gate.claim(owner_pid=os.getpid(), parent_pid=parent)
            stack.callback(gate.release_claim, owner_pid=os.getpid(), token=token)
        _check_closed(source)
        return _import(source, target)


def main():
    try:
        if len(sys.argv) != 2:
            raise MigrationError("请选择原版程序目录。")
        message = migrate(sys.argv[1], Path(__file__).resolve().parents[1])
        print(json.dumps({"ok": True, "message": message}))
        return 0
    except MigrationError as exc:
        message = str(exc)
    except InstallationBusy:
        message = "请完全退出原版和增强版其他窗口及后台服务，再试一次。"
    except (PayloadUnreadable, ModelSourceUnavailable):
        message = "当前 Windows 账号无法验证分析密钥、加密内容或模型档案，请使用原账号并检查备份。"
    except sqlite3.Error:
        message = "分析库无法读取或完整性校验失败，请在原版检查后重试。"
    except Exception:
        message = "迁移未完成，请检查目录安全性、磁盘空间、文件权限及版本兼容性。"
    print(json.dumps({"ok": False, "message": message}))
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
