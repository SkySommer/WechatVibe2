"""Read only saved portrait aggregates for the active group and analysis source."""
import json
from subprocess import SubprocessError

from api_portrait_statistics import valid_statistics
from backend_contracts import LOCAL_SOURCE_ID, mood_from_progress
from batch_state import BATCH_VERSION
from payload_crypto import PayloadUnreadable
from portrait_contracts import api_portrait_scope
from profile_signals import keywords_from_counts, summary_from_aggregate
from profile_state import traits_from_state


def _profile(state, group):
    # Mirror BackendService._profile_locked without scheduling jobs or deriving MBTI.
    if not isinstance(state, dict) or type(state.get("count")) is not int or state["count"] <= 0:
        return None
    if type(state.get("targetCount")) is not int or not 0 < state["targetCount"] <= state["count"]:
        return None
    mood = mood_from_progress(state)
    keywords = keywords_from_counts(state["words"])
    return {"traits": traits_from_state(state), "keywords": keywords, "mood": mood,
            "summary": summary_from_aggregate(state["targetCount"], state["broad"], mood, keywords, group),
            "analyzedCount": state["count"]}


def _local_rows(conn, account, user, version):
    # BatchStateStore initialization and ResultStore.profile_state both write to
    # SQLite. Project only their saved aggregate columns, never the text context.
    scope = (account, user, version)
    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='batch_progress_v1'").fetchone():
        yield from conn.execute(
            "SELECT subject,state_json FROM batch_progress_v1 WHERE account=? AND session=? "
            "AND base_version=? AND batch_version=?", (*scope, BATCH_VERSION))
    yield from conn.execute(
        "SELECT subject,state FROM profile_state_v1 WHERE account=? AND session=? AND version=?",
        scope)


def _api_state(store, raw, version, complete):
    resume = store.cipher.loads(raw)
    if not isinstance(resume, dict):
        return None
    # During a rebuild the UI may still display a previous complete checkpoint.
    # Use it only when its classifier is also current.
    display = resume.get("portraitDisplayStatistics")
    if not complete and valid_statistics(display, version, allow_historical_pending=True):
        return display["state"]
    current = resume.get("portraitStatistics")
    if valid_statistics(current, version, allow_historical_pending=resume.get("portraitLedgerVersion") == 1):
        return current["state"]
    return None


def profiles(backend, store, account, user, source):
    if not user.endswith("@chatroom") or not source or store.cache_suspended(account, source):
        return {}
    local = source == LOCAL_SOURCE_ID
    try:
        version = (backend.analyzer.analysis_version() if local
                   else backend.api_portrait_analyzer.portrait_version())
    except (RuntimeError, OSError, SubprocessError):
        # No reliable version means there is no safe cache match.
        return {}
    if not isinstance(version, str) or not version:
        return {}
    result, seen = {}, set()
    with store.connect() as conn:
        conn.execute("BEGIN")
        if local:
            rows = ((subject or user, raw, None) for subject, raw in _local_rows(conn, account, user, version))
        else:
            rows = conn.execute("SELECT subject,resume_json,complete FROM api_portrait_v1 "
                                "WHERE account=? AND session=? AND source_id=? AND resume_json IS NOT NULL",
                                (account, user, api_portrait_scope(source)))
        for subject, raw, complete in rows:
            if not subject or subject in seen:
                continue
            # Even an empty new checkpoint supersedes legacy state.
            seen.add(subject)
            try:
                state = json.loads(raw) if local else _api_state(store, raw, version, complete)
                profile = _profile(state, subject == user)
            except (PayloadUnreadable, ValueError, TypeError, KeyError, AttributeError, OverflowError):
                # One damaged optional cache row must not hide other subjects.
                continue
            if profile:
                result[subject] = profile
    return result
