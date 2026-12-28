"""Cache-only reads and atomic checkpoints for the four group views.

Use the same ResultStore, protected payloads and source namespace as group_plus.
Opening a view must never call profile(), schedule a job or access message history.
"""
import hashlib
import json

from api_portrait_statistics import valid_statistics
from backend_contracts import LOCAL_SOURCE_ID, SHARED_GROUP_SOURCE, mood_from_progress
from batch_state import BATCH_VERSION
from group_plus import SYSTEM, LIGHT_KEYS

# Feature results whose batches may run on the light model; their checkpoints
# follow the source that actually executed them.
LIGHT_FEATURE_KEYS = {"topics": "topics-v1", "member_summaries": "member_summaries"}
from message_contracts import FINE_LABEL_SCHEMA, api_insight_scope
from payload_crypto import PayloadUnreadable
from portrait_contracts import api_portrait_scope
from profile_signals import keywords_from_counts, summary_from_aggregate
from profile_state import traits_from_state

FEATURES = ("network", "roles", "topics", "fun", "member_summaries", "annual")
STYLES = ("幽默锐评版", "客观分析版", "温情回忆版")


def digest(*values):
    return hashlib.sha256(json.dumps(values, sort_keys=True).encode()).hexdigest()


def checked_bounds(value):
    if (not isinstance(value, list) or len(value) != 2 or
            any(type(t) is not int or abs(t) > 8640000000000000 for t in value) or value[0] > value[1]):
        raise ValueError("invalid group range")
    return value


def _states(db, store, scope, source, version):
    if source == LOCAL_SOURCE_ID:
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='batch_progress_v1'").fetchone():
            yield from db.execute("SELECT subject,state_json FROM batch_progress_v1 WHERE account=? AND "
                                  "session=? AND base_version=? AND batch_version=?", (*scope, version, BATCH_VERSION))
        yield from db.execute("SELECT subject,state FROM profile_state_v1 WHERE account=? AND "
                              "session=? AND version=?", (*scope, version))
    else:
        yield from db.execute("SELECT subject,resume_json FROM api_portrait_v1 WHERE account=? AND "
                              "session=? AND source_id=? AND resume_json IS NOT NULL",
                              (*scope, api_portrait_scope(source)))


def _profiles(store, scope, source, version):
    result = {}
    with store.connect() as db:
        db.execute("BEGIN")
        for subject, raw in _states(db, store, scope, source, version):
            name = subject or scope[1]
            if name in result:
                continue
            try:
                if source == LOCAL_SOURCE_ID:
                    state = json.loads(raw)
                else:
                    saved = store.cipher.loads(raw)
                    stats = saved.get("portraitStatistics")
                    if not valid_statistics(stats, version, allow_historical_pending=saved.get("portraitLedgerVersion") == 1):
                        continue
                    state = stats["state"]
                if not state["targetCount"]:
                    continue
                keywords = keywords_from_counts(state["words"])
                mood = mood_from_progress(state)
                result[name] = dict(analyzedCount=state["count"], keywords=keywords, mood=mood,
                                    traits=traits_from_state(state),
                                    summary=summary_from_aggregate(state["targetCount"], state["broad"],
                                                                   mood, keywords, name == scope[1]))
            except (PayloadUnreadable, KeyError, AttributeError, ValueError, TypeError):
                # An unreadable optional portrait cannot invalidate other members.
                continue
    # Manual report names are display-only overrides: portrait entries are keyed
    # by the member id (the group entry keeps its session key), so identity never
    # changes and cached analysis results stay valid.
    aliases = store.member_alias_list(scope[0], scope[1])
    renamed = {}
    for name, profile in result.items():
        override = (aliases.get(name) or {}).get("reportName")
        renamed[override or name] = profile
    return renamed


class Snapshots:
    def __init__(self, store, identity, version, request, feature_sources=None):
        self.store = store
        self.identity = identity
        self.feature_sources = feature_sources or {}
        self.shared_identity = (identity[0], identity[1], SHARED_GROUP_SOURCE + ":plus")
        self.versions = request.get("versions", {})
        if not isinstance(self.versions, dict):
            raise ValueError("invalid feature versions")
        # Feature results stay under the per-source root (unchanged digest basis, so
        # caches written before the shared layer remain valid).
        self.root = "view/" + digest(1, version, BATCH_VERSION, FINE_LABEL_SCHEMA, api_insight_scope(identity[-1]))
        self.shared_root = "view/" + digest(1, "shared", BATCH_VERSION)
        self.latest = self.read(self.shared_root + "/last")
        if self.latest is None:
            self.latest = self.read_source(self.root + "/last")
        bounds = self.latest if request.get("latest") and self.latest else request.get("bounds")
        self.bounds = checked_bounds(bounds)
        self.window = self.root + "/" + digest(bounds)
        self.shared_window = self.shared_root + "/" + digest(bounds)
        self.start_key = self.shared_root + "/start/" + digest(bounds[0])
        self.prefix = self.read(self.start_key)
        if self.prefix is None:
            self.prefix = self.read_source(self.root + "/start/" + digest(bounds[0]))

    def key(self, feature, style=""):
        if feature in ("stats", "pending"):
            return self.shared_window + "/" + feature
        if feature not in FEATURES or (feature == "fun" and style not in STYLES):
            raise ValueError("unknown feature or style")
        return self.window + "/" + feature + "/" + digest(SYSTEM, self.versions.get(feature), style)

    def read(self, key):
        try:
            return self.store.group_plus_get((*self.shared_identity, key))
        except PayloadUnreadable:
            return None

    def _feature_identity(self, feature):
        source = self.feature_sources.get(feature)
        return ((self.identity[0], self.identity[1], source + ":plus")
                if source else self.identity)

    def read_source(self, key, feature=None):
        identity = self._feature_identity(feature) if feature else self.identity
        try:
            return self.store.group_plus_get((*identity, key))
        except PayloadUnreadable:
            return None

    def resume(self):
        prefix = self.key("pending") + "/"
        with self.store.connect() as db:
            rows = db.execute("SELECT payload FROM group_plus_v1 WHERE account=? AND session=? AND "
                              "source_id=? AND digest LIKE ? ORDER BY rowid",
                              (*self.shared_identity, prefix + "%"))
            state = {}
            shared_rows = False
            for raw, in rows:
                shared_rows = True
                state.update(self.store.cipher.loads(raw))
        if shared_rows:
            if not state:
                return None
            pages = self.store.group_messages_window(self.identity[0], self.identity[1], self.bounds)
            return dict(state, pages=pages)
        # Checkpoints written before the shared layer kept pages inside the payload;
        # read them without rewriting so an old cache stays usable.
        with self.store.connect() as db:
            rows = db.execute("SELECT payload FROM group_plus_v1 WHERE account=? AND session=? AND "
                              "source_id=? AND digest LIKE ? ORDER BY rowid",
                              (*self.identity, self.window + "/pending/%"))
            pages, state = [], {}
            for raw, in rows:
                chunk = self.store.cipher.loads(raw)
                pages.extend(chunk.pop("pages", []))
                state.update(chunk)
            return dict(state, pages=pages) if state or pages else None

    def open(self):
        pending = self.resume()
        stats = self.read(self.key("stats"))
        if stats is None:
            stats = self.read_source(self.window + "/stats")
        if not stats and self.prefix and self.bounds[1] > self.prefix[1]:
            # An expanded end date can use the old prefix, but not its read cursor.
            stats = self.read(self.shared_root + "/" + digest(self.prefix) + "/stats")
            if stats is None:
                stats = self.read_source(self.root + "/" + digest(self.prefix) + "/stats")
        ai = {}
        if stats:
            for feature in FEATURES:
                for style in STYLES if feature == "fun" else ("",):
                    value = self.read_source(self.key(feature, style), feature)
                    if value:
                        ai[style or feature] = value
        return dict(stats=stats, ai=ai, pending=pending, lastBounds=self.latest,
                    usage=self.store.group_usage_totals(self.identity[0], self.identity[1]))

    def save(self, request, validate):
        feature, value = request.get("feature"), request.get("value")
        if not isinstance(value, dict):
            raise ValueError("invalid checkpoint")
        key = self.key(feature, request.get("style", "") if feature == "fun" else "")
        prefix = self.key("pending") + "/"
        pointer = self.store.cipher.dumps(self.bounds)
        if feature == "pending":
            # Row payloads feed the shared standardized message table; the checkpoint
            # keeps only collection state, so per-source labels stay out of shared data.
            rows = [row for page in value.get("pages") or [] if isinstance(page, list)
                    for row in page if isinstance(row, dict)]
            with self.store.connect() as db:
                db.execute("BEGIN IMMEDIATE")
                validate()
                self.store.group_messages_put(self.identity[0], self.identity[1], rows, conn=db)
                if value.get("first") or not value:
                    db.execute("DELETE FROM group_plus_v1 WHERE account=? AND session=? AND source_id=? "
                               "AND digest LIKE ?", (*self.shared_identity, prefix + "%"))
                if value:
                    state = {name: value[name] for name in ("base", "first", "before", "done", "matched")
                             if name in value}
                    db.execute("INSERT OR REPLACE INTO group_plus_v1 VALUES (?,?,?,?,?)",
                               (*self.shared_identity,
                                prefix + digest(value.get("before"), value.get("done", False)),
                                self.store.cipher.dumps(state)))
                    db.execute("INSERT OR REPLACE INTO group_plus_v1 VALUES (?,?,?,?,?)",
                               (*self.shared_identity, self.shared_root + "/last", pointer))
                    self.store.group_message_inventory_save(self.identity[0], self.identity[1],
                                                            value.get("before"), conn=db)
                else:
                    # An explicit reset must hide legacy pages too, or the fallback
                    # below would resurrect them on the next open.
                    db.execute("INSERT OR REPLACE INTO group_plus_v1 VALUES (?,?,?,?,?)",
                               (*self.shared_identity, prefix + "reset", self.store.cipher.dumps({})))
            return
        payload = self.store.cipher.dumps(value)
        identity = self.shared_identity if feature == "stats" else self._feature_identity(feature)
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            validate()
            if feature == "stats":
                # A completed analysis retires the pending state, so a later re-run
                # of the same window re-collects and picks up new messages.
                db.execute("DELETE FROM group_plus_v1 WHERE account=? AND session=? AND source_id=? "
                           "AND digest LIKE ?", (*self.shared_identity, self.key("pending") + "/%"))
            if feature == "stats" and self.prefix and self.bounds[1] > self.prefix[1]:
                prior = self.root + "/" + digest(self.prefix)
                # Existing AI checkpoints can supply a verified prefix after
                # restart. The UI checks the snapshot token and last ID.
                for name in FEATURES:
                    for style in STYLES if name == "fun" else ("",):
                        dest = self.key(name, style)
                        db.execute("INSERT OR IGNORE INTO group_plus_v1 "
                                   "SELECT account,session,source_id,?,payload FROM group_plus_v1 "
                                   "WHERE account=? AND session=? AND source_id=? AND digest=?",
                                   (dest, *self._feature_identity(name),
                                    prior + dest[len(self.window):]))
            if feature == "stats":
                db.execute("INSERT OR REPLACE INTO group_plus_v1 VALUES (?,?,?,?,?)",
                           (*self.shared_identity, self.start_key, pointer))
            db.execute("INSERT OR REPLACE INTO group_plus_v1 VALUES (?,?,?,?,?)",
                       (*identity, key, payload))
            db.execute("INSERT OR REPLACE INTO group_plus_v1 VALUES (?,?,?,?,?)",
                       (*self.shared_identity, self.shared_root + "/last", pointer))


def dispatch(backend, request):
    account, workdir, store = backend._scoped_identity()
    user = request.get("user")
    if not isinstance(user, str) or not user.endswith("@chatroom") or account != request.get("account"):
        raise ValueError("invalid group or account")
    scope = backend._capture_scope(account, workdir)
    with backend.api_lock:
        source = backend.active_model_source_id
        revision = backend.model_source_revision
        if request.get("sourceId") != source:
            raise ValueError("model changed")
        epoch = backend._analysis_epoch(account, user, source)

    def validate():
        backend._assert_scope(scope)
        backend._assert_model_revision(revision)
        backend._assert_analysis_epoch(epoch)
        if store.cache_suspended(account, source):
            raise ValueError("suspended cache")

    validate()
    action = request.get("action")
    if action == "labels":
        ids = request.get("ids")
        if not isinstance(ids, list) or len(ids) > 200 or not all(isinstance(i, str) for i in ids):
            raise ValueError("invalid label ids")
        data = {} if source == LOCAL_SOURCE_ID else store.api_insight_view(account, user, api_insight_scope(source), ids)
        validate()
        return {"labels": data}
    version = (backend.analyzer.analysis_version() if source == LOCAL_SOURCE_ID
               else backend.api_portrait_analyzer.portrait_version())
    light = backend.plus_light_snapshot()
    feature_sources = ({name: light[0] for name in LIGHT_FEATURE_KEYS}
                       if light is not None and light[2] else {})
    snapshots = Snapshots(store, (account, user, source + ":plus"), version, request,
                          feature_sources=feature_sources)
    if action == "open":
        result = snapshots.open()
        result["profiles"] = _profiles(store, (account, user), source, version)
        validate()
        return result
    if action == "save":
        snapshots.save(request, validate)
        return {"ok": True}
    raise ValueError("invalid cache operation")
