"""Controlled query surface for layer-3 agent analysis.

Every tool enforces hard caps so one agent run can never scan the whole
history: clamped limits, validated bounds, and a shared character budget
across the run. The surface reads the shared standardized message layer
and saved analysis results; it never reads the WeChat databases directly.
"""
import group_snapshots

MAX_SEARCH_RESULTS = 30
MAX_MEMBER_ROWS = 200
MAX_PAIR_ROWS = 200
MAX_QUERY_CHARS = 64
MAX_QUERIES_PER_ROUND = 4
RESULT_BUDGET_CHARS = 60000

TOOLS = ("overview", "member_stats", "reply_pairs", "search_messages", "member_profiles")


class BudgetExhausted(RuntimeError):
    pass


class AgentQueries:
    def __init__(self, store, account, user, source, version, bounds=None):
        self.store = store
        self.account = account
        self.user = user
        self.bounds = bounds
        self.source = source
        self.version = version
        self.remaining = RESULT_BUDGET_CHARS

    def _budget(self, payload):
        spent = len(payload)
        if spent >= self.remaining:
            raise BudgetExhausted()
        self.remaining -= spent
        return payload

    def _clamped(self, args, cap):
        try:
            limit = int(args.get("limit", cap))
        except (TypeError, ValueError):
            limit = cap
        return max(1, min(limit, cap))

    def _bounds(self, args):
        bounds = args.get("bounds") or self.bounds
        if (not isinstance(bounds, list) or len(bounds) != 2 or
                any(type(value) is not int for value in bounds) or bounds[0] > bounds[1]):
            return self.bounds
        return bounds

    def run(self, tool, args):
        """Execute one controlled query and return a JSON-able payload."""
        args = args if isinstance(args, dict) else {}
        if self.remaining <= 0:
            raise BudgetExhausted()
        if tool == "overview":
            return self._budget(self.store.group_message_overview(
                self.account, self.user, self._bounds(args)))
        if tool == "member_stats":
            return self._budget(self.store.group_member_aggregates(
                self.account, self.user, self._bounds(args),
                limit=self._clamped(args, MAX_MEMBER_ROWS)))
        if tool == "reply_pairs":
            return self._budget(self.store.group_reply_pairs(
                self.account, self.user, self._bounds(args),
                limit=self._clamped(args, MAX_PAIR_ROWS)))
        if tool == "search_messages":
            query = str(args.get("query") or "").strip()[:MAX_QUERY_CHARS]
            if not query:
                return self._budget({"error": "search query required"})
            return self._budget(self.store.group_messages_search(
                self.account, self.user, query, sender=args.get("sender") or None,
                bounds=self._bounds(args), limit=self._clamped(args, MAX_SEARCH_RESULTS)))
        if tool == "member_profiles":
            profiles = group_snapshots._profiles(self.store, (self.account, self.user),
                                                 self.source, self.version)
            capped = {}
            for name, profile in list(profiles.items())[:MAX_MEMBER_ROWS]:
                capped[name] = {"analyzedCount": profile.get("analyzedCount"),
                                "mood": profile.get("mood"),
                                "keywords": (profile.get("keywords") or [])[:8],
                                "traits": profile.get("traits"),
                                "summary": (profile.get("summary") or "")[:160]}
            return self._budget(capped)
        return {"error": "unknown tool"}
