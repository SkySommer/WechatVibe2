"""Account-scoped extension snapshots. Never starts an analysis job."""
import hashlib
import json

from backend_contracts import LOCAL_SOURCE_ID
from group_plus import SYSTEM
from message_contracts import api_insight_scope, FINE_LABEL_SCHEMA

FEATURES = ("network", "roles", "topics", "fun")
STYLES = ("幽默锐评版", "客观分析版", "温情回忆版")


def fingerprint(parts):
    return hashlib.sha256(json.dumps(parts, separators=(",", ":")).encode()).hexdigest()


def range_key(request):
    bounds = request.get("bounds")
    if (not isinstance(bounds, list) or len(bounds) != 2
            or any(type(i) is not int or abs(i) > 8640000000000000 for i in bounds)
            or bounds[0] > bounds[1]):
        raise ValueError("invalid range")
    return fingerprint(bounds)


def cache(backend, request):
    user = request.get("user")
    action = request.get("action")
    if not isinstance(user, str) or not user.endswith("@chatroom"):
        raise ValueError("invalid group")
    account, workdir, store = backend._scoped_identity()
    scope = backend._capture_scope(account, workdir)
    with backend.api_lock:
        source = backend.active_model_source_id
        revision = backend.model_source_revision
        epoch = backend._analysis_epoch(account, user, source)
    if account != request.get("account") or source != request.get("sourceId"):
        raise ValueError("scope changed")

    def check():
        backend._assert_scope(scope)
        backend._assert_model_revision(revision)
        if (backend._analysis_epoch(account, user, source) != epoch or
                store.cache_suspended(account, source)):
            raise ValueError("analysis suspended")

    check()
    if action == "labels":
        ids = request.get("ids")
        if not isinstance(ids, list) or len(ids) > 200 or not all(isinstance(i, str) for i in ids):
            raise ValueError("invalid ids")
        labels = store.api_insight_view(account, user, api_insight_scope(source), ids) if source != LOCAL_SOURCE_ID else {}
        check()
        return {"labels": labels}
    versions = request.get("versions")
    if not isinstance(versions, dict) or any(not isinstance(versions.get(k), str) for k in FEATURES):
        raise ValueError("missing prompt version")
    window = range_key(request)
    identity = (account, user, source + ":plus")
    local = backend.analyzer.analysis_version() if source == LOCAL_SOURCE_ID else None
    classifier = backend.api_portrait_analyzer.portrait_version() if source != LOCAL_SOURCE_ID else None
    base = fingerprint(["graph-2", local, FINE_LABEL_SCHEMA, api_insight_scope(source), classifier])

    def key(feature, style=""):
        version = base if feature in ("stats", "awards") else fingerprint([SYSTEM, versions[feature], style, base])
        return (*identity, f"{feature}:{window}:{version}")

    if action == "open":
        from plus_profiles import profiles
        result = {"stats": store.group_plus_get(key("stats")),
                  "profiles": profiles(backend, store, account, user, source), "ai": {}}
        if result["stats"]:
            result["awards"] = store.group_plus_get(key("awards"))
            for feature in FEATURES:
                for style in STYLES if feature == "fun" else ("",):
                    value = store.group_plus_get(key(feature, style))
                    if value:
                        result["ai"][style or feature] = value
        elif request.get("overlap") is True:
            # The default 30-day window moves at midnight. Only offer the last
            # compatible classification as a candidate for exact row matching.
            suffix = key("topics")[-1].split(":")[-1]
            with store.connect() as conn:
                row = conn.execute(
                    "SELECT digest FROM group_plus_v1 WHERE account=? AND session=? "
                    "AND source_id=? AND digest LIKE ? ORDER BY rowid DESC LIMIT 1",
                    (*identity, "topics:%:" + suffix)).fetchone()
            if row:
                other = row[0].split(":")[1]
                record = store.group_plus_get((*identity, row[0]))
                old = store.group_plus_get((*identity, f"stats:{other}:{base}"))
                if old and record and old.get("lineage") == record.get("lineage"):
                    lo, hi = request["bounds"]
                    result["overlap"] = {
                        "rows": [m for m in old["messages"][:record["size"]] if lo <= m["time"] <= hi],
                        "topics": record["value"]}
        check()
        return result

    feature = request.get("feature")
    if feature not in (*FEATURES, "stats", "awards"):
        raise ValueError("invalid feature")
    style = request.get("style") if feature == "fun" else ""
    if feature == "fun" and style not in STYLES:
        raise ValueError("invalid style")
    with backend.api_lock:
        check()
        if action == "reset" and feature in FEATURES:
            store.group_plus_reset(identity, feature, window)
        elif action == "save" and isinstance(request.get("value"), dict):
            store.group_plus_save(key(feature, style), request["value"])
        else:
            raise ValueError("invalid cache operation")
    return {"ok": True}
