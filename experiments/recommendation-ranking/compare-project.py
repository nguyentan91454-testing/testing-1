import argparse
import hashlib
import json
import math
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path

from compare import ROOT, Samples, run_comparison


WEIGHTS = {"VIEW": 1, "ADD_TO_CART": 3, "PURCHASE": 4}
FEATURES = [
    "prior_session_count", "prior_purchase_session_count", "views_in_prefix",
    "cart_adds_in_prefix", "preference_weight", "shares_category_with_anchor",
    "shares_space_with_anchor", "shares_style_with_anchor", "price_similarity",
    "stock", "cosine_with_anchor",
]


def prepare(data, digest, stream):
    catalog = data["catalog"]
    sessions = sorted(data["sessions"], key=lambda session: session[0][0])
    split = len(sessions) * 4 // 5
    cutoff = sessions[split][0][0]
    if max(event[0] for session in sessions[:split] for event in session) >= cutoff:
        raise ValueError("Training and test sessions overlap at the cutoff.")
    train, test = Samples(), Samples()
    seen, bought = Counter(), Counter()
    pairs = defaultdict(Counter)
    queries = []
    dropped = Counter()
    for index, events in enumerate(sessions):
        testing = index >= split
        first_purchase = next((ts for ts, _, kind in events if kind == "PURCHASE"), None)
        if first_purchase is not None:
            prefix = [(item, WEIGHTS[kind]) for ts, item, kind in reversed(events)
                      if ts < first_purchase and item in catalog][:30]
            relevant = {item for ts, item, kind in events if ts == first_purchase and kind == "PURCHASE"}
            group = "test" if testing else "train"
            if prefix:
                preferences = {}
                for position, (item, weight) in enumerate(prefix):
                    preferences[item] = max(preferences.get(item, 0), weight / (1 + position / 8))
                anchor = max(preferences, key=preferences.get)
                candidates = sorted(catalog.keys() - {anchor})
                labels = [int(item in relevant) for item in candidates]
                if testing or any(labels):
                    interactions = Counter(prefix)
                    neighbors = pairs.get(anchor, {})
                    similarities = {item: count / math.sqrt(seen[anchor] * seen[item])
                                    for item, count in neighbors.items()}
                    _, anchor_price, *anchor_facets, _ = catalog[anchor]
                    rows = []
                    for item in candidates:
                        _, price, *facets, stock = catalog[item]
                        rows.append([
                            seen[item], bought[item], interactions[item, 1], interactions[item, 3],
                            preferences.get(item, 0),
                            *(int(bool(left) and left == right) for left, right in zip(anchor_facets, facets)),
                            min(price, anchor_price) / max(price, anchor_price) if price and anchor_price else 0,
                            stock, similarities.get(item, 0),
                        ])
                    if testing:
                        test.add(rows, labels, (candidates, relevant))
                        queries.append({"candidates": candidates, "interactions": prefix,
                                        "similarities": list(similarities.items())})
                    else:
                        train.add(rows, labels)
                else:
                    dropped[group + "_without_positive_candidate"] += 1
            else:
                dropped[group + "_without_prefix"] += 1
        else:
            dropped[("test" if testing else "train") + "_without_purchase"] += 1

        if not testing:
            items = {item for _, item, _ in events if item in catalog}
            seen.update(items)
            bought.update({item for _, item, kind in events if kind == "PURCHASE" and item in catalog})
            for item in items:
                pairs[item].update(items - {item})

    stream.write(json.dumps({"catalog": catalog, "sales": {}, "queries": queries}) + "\n")
    return train, test, set(seen), {
        "dataset": "Project · phiên mô phỏng",
        "sha256": digest,
        "sessions": len(sessions),
        "training_sessions": split,
        "test_sessions": len(sessions) - split,
        "test_start": datetime.fromtimestamp(cutoff / 1000, UTC).isoformat(),
        "catalog_products": len(catalog),
        "events": dict(Counter(kind for events in sessions for _, _, kind in events)),
        "excluded_queries": dict(dropped),
        "features": FEATURES,
    }


def main():
    parser = argparse.ArgumentParser(description="Benchmark next-purchase ranking on the project's demo sessions.")
    parser.add_argument("--data", type=Path, default=ROOT / "data" / "project-snapshot.json")
    parser.add_argument("--output", type=Path, default=ROOT / "results-project.json")
    args = parser.parse_args()
    source = args.data.read_bytes()
    data = json.loads(source)
    run_comparison(lambda stream: prepare(data, hashlib.sha256(source).hexdigest(), stream), args.output)


if __name__ == "__main__":
    main()
