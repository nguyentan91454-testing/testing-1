import argparse
import csv
import hashlib
import json
import math
from collections import Counter, defaultdict, deque
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from compare import ROOT, Samples, run_comparison


DAY = 86_400_000
HALF_HOUR = 1_800_000
WEIGHTS = {"view": 1, "addtocart": 3, "transaction": 4}
FEATURES = [
    "past_views", "past_cart_adds", "past_transactions",
    "recent_visitor_views", "recent_visitor_cart_adds", "recent_visitor_transactions",
    "hours_since_last_interaction_with_item", "prior_interaction_weight",
    "shares_category_with_anchor", "cosine_with_anchor",
]


def read_events(path):
    def rows():
        with path.open(newline="", encoding="utf-8-sig") as source:
            for ts, visitor, event, item, transaction in csv.reader(source):
                if event in WEIGHTS:
                    yield int(ts), int(visitor), WEIGHTS[event], int(item), int(transaction or -1)

    dtype = [("ts", "i8"), ("visitor", "i4"), ("weight", "i1"), ("item", "i4"), ("transaction", "i4")]
    return np.sort(np.fromiter(rows(), dtype=dtype), order="ts", kind="stable")


def read_properties(paths):
    # Keep only the properties the storefront can interpret.
    changes = []
    for path in paths:
        with path.open(encoding="utf-8-sig") as source:
            next(source)
            for row in source:
                ts, item, key, value = row.rstrip().split(",", 3)
                if key == "categoryid":
                    changes.append((int(ts), int(item), key, value))
                elif key == "available" and value in {"0", "1"}:
                    changes.append((int(ts), int(item), key, value == "1"))
    return iter(sorted(changes))


def update_sessions(sessions, counts, cooccurrence):
    for _, items in sessions.values():
        counts.update(items)
        if len(items) > 1:
            for item in items:
                cooccurrence[item].update(items - {item})


def date_string(day):
    return datetime.fromtimestamp(day * DAY / 1000, UTC).date().isoformat()


def prepare(events, changes, stream, digest):
    timestamps = events["ts"]
    days, starts = np.unique(timestamps // DAY, return_index=True)
    cutoff = int(days[int(0.8 * len(days))])
    visitors = set(events["visitor"][events["weight"] == WEIGHTS["transaction"]].tolist())
    histories = defaultdict(lambda: deque(maxlen=30))
    totals = {weight: Counter() for weight in WEIGHTS.values()}
    popularity = Counter()
    session_counts = Counter()
    pairs = defaultdict(Counter)
    categories, available = {}, {}
    change = next(changes, None)
    train, test = Samples(), Samples()
    excluded_queries = Counter()
    bounds = [*starts, len(events)]
    for index, day_value in enumerate(days):
        day = int(day_value)
        start = day * DAY
        if day == cutoff:
            train_catalog = set(popularity)
        while change is not None and change[0] < start:
            _, item, key, value = change
            (categories if key == "categoryid" else available)[item] = value
            change = next(changes, None)

        current = events[bounds[index]:bounds[index + 1]].tolist()
        orders = defaultdict(set)
        for _, visitor, weight, item, transaction in current:
            if weight == WEIGHTS["transaction"]:
                orders[visitor, transaction].add(item)

        common = [item for item, _ in popularity.most_common(60)]
        query_batch = []
        snapshot_items = set()
        for (visitor, _), target in orders.items():
            recent = [(ts, item, weight) for ts, item, weight in reversed(histories[visitor])
                      if ts >= start - 7 * DAY]
            split = "train" if day < cutoff else "test"
            if not recent:
                excluded_queries[split + "_without_recent_history"] += 1
                continue
            preferences = {}
            for position, (_, item, weight) in enumerate(recent):
                preferences[item] = max(preferences.get(item, 0), weight / (1 + position / 8))
            anchor = max(preferences, key=preferences.get)
            neighbors = pairs.get(anchor, {})
            similarities = {
                item: count / math.sqrt(session_counts[anchor] * session_counts[item])
                for item, count in neighbors.items()
            }
            closest = sorted(similarities, key=lambda item: (-similarities[item], item))[:30]
            pool = set(common).union(preferences, closest)
            candidates = sorted(item for item in pool if item != anchor and available.get(item, True))
            labels = [int(item in target) for item in candidates]
            if not candidates or (day < cutoff and (not any(labels) or all(labels))):
                excluded_queries[split + "_without_usable_candidates"] += 1
                continue

            personal = Counter((item, weight) for _, item, weight in recent)
            last_seen = {item: ts for ts, item, _ in reversed(recent)}
            rows = []
            anchor_category = categories.get(anchor)
            for item in candidates:
                hours_since = (start - last_seen[item]) / 3_600_000 if item in last_seen else -1
                rows.append([
                    *(totals[weight][item] for weight in WEIGHTS.values()),
                    *(personal[item, weight] for weight in WEIGHTS.values()),
                    hours_since, preferences.get(item, 0),
                    int(anchor_category is not None and categories.get(item) == anchor_category),
                    similarities.get(item, 0),
                ])
            if day < cutoff:
                train.add(rows, labels)
            else:
                ids = list(map(str, candidates))
                test.add(rows, labels, (ids, set(map(str, target))))
                linked = [[str(item), similarities[item]] for item in candidates if item in similarities]
                if similarities and not linked:
                    item = next(iter(similarities))
                    linked.append([str(item), similarities[item]])
                query_batch.append({
                    "candidates": ids,
                    "interactions": [[str(item), weight] for _, item, weight in recent],
                    "similarities": linked,
                })
                snapshot_items.update(candidates)
                snapshot_items.update(preferences)
        if query_batch:
            catalog = {str(item): ["", 0, categories.get(item)] for item in sorted(snapshot_items)}
            stream.write(json.dumps({"catalog": catalog, "sales": {}, "queries": query_batch}) + "\n")

        # A day's activity becomes visible after that day's predictions.
        sessions = {}
        for ts, visitor, weight, item, _ in current:
            totals[weight][item] += 1
            popularity[item] += weight
            if visitor in visitors:
                histories[visitor].append((ts, item, weight))
            if day < cutoff:
                last, items = sessions.get(visitor, (ts, set()))
                if ts - last > HALF_HOUR:
                    update_sessions({visitor: (last, items)}, session_counts, pairs)
                    items = set()
                if len(items) < 20:
                    items.add(item)
                sessions[visitor] = (ts, items)
        if day < cutoff:
            update_sessions(sessions, session_counts, pairs)

    return train, test, set(map(str, train_catalog)), {
        "dataset": "Retailrocket",
        "sha256": digest,
        "first_event_date_utc": date_string(int(days[0])),
        "last_event_date_utc": date_string(int(days[-1])),
        "test_start": date_string(cutoff),
        "events": {event: int(np.count_nonzero(events["weight"] == weight)) for event, weight in WEIGHTS.items()},
        "unique_visitors": int(len(np.unique(events["visitor"]))),
        "excluded_queries": dict(excluded_queries),
        "features": FEATURES,
    }


def main():
    parser = argparse.ArgumentParser(description="Compare three recommendation methods on Retailrocket.")
    parser.add_argument("--events", type=Path, default=ROOT / "data" / "retailrocket-events.csv")
    parser.add_argument("--properties", nargs="+", type=Path, default=[
        ROOT / "data" / "retailrocket-properties-part1.csv",
        ROOT / "data" / "retailrocket-properties-part2.csv",
    ])
    parser.add_argument("--output", type=Path, default=ROOT / "results-retailrocket.json")
    args = parser.parse_args()
    with args.events.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    events = read_events(args.events)
    print(f"Read {len(events):,} Retailrocket events.", flush=True)
    changes = read_properties(args.properties)
    print("Loaded category and availability changes.", flush=True)
    run_comparison(lambda stream: prepare(events, changes, stream, digest), args.output)


if __name__ == "__main__":
    main()
