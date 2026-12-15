import argparse
import json
import math
from collections import Counter, defaultdict, deque
from pathlib import Path

import numpy as np

from compare import ROOT


WEIGHTS = {"VIEW": 1, "ADD_TO_CART": 3, "PURCHASE": 4}
DAY = 86_400_000
SESSION_GAP = 30 * 60_000
K = 4


def build_queries(data):
    catalog, sessions = data["catalog"], data["sessions"]
    ordered = sorted(sessions, key=lambda events: events[0][0])
    split = int(0.8 * len(ordered))
    training_sessions, test_sessions = ordered[:split], ordered[split:]
    item_counts = Counter()
    popularity = Counter()
    pair_counts = defaultdict(Counter)

    for session in training_sessions:
        basket = set()
        previous_time = None
        for timestamp, product_id, event_type in session:
            if previous_time is not None and timestamp - previous_time > SESSION_GAP:
                if len(basket) > 1:
                    item_counts.update(basket)
                    for product in basket:
                        pair_counts[product].update(basket - {product})
                basket = set()
            basket.add(product_id)
            popularity[product_id] += WEIGHTS[event_type]
            previous_time = timestamp
        if len(basket) > 1:
            item_counts.update(basket)
            for product in basket:
                pair_counts[product].update(basket - {product})

    # The active co-occurrence table is fixed at the training cutoff.
    similarities = {}
    for product, related in pair_counts.items():
        similarities[product] = [
            [other, count / math.sqrt(item_counts[product] * item_counts[other])]
            for other, count in sorted(related.items(), key=lambda item: (-item[1], item[0]))
        ]

    queries = []
    next_id = 0
    for session in test_sessions:
        history = deque()
        for timestamp, product_id, event_type in session:
            if event_type == "VIEW" and history:
                recent = [(seen_at, seen_id, WEIGHTS[kind]) for seen_at, seen_id, kind in reversed(history)
                          if seen_at >= timestamp - 7 * DAY][:30]
                preferences = {}
                for position, (_, seen_id, weight) in enumerate(recent):
                    preferences[seen_id] = max(
                        preferences.get(seen_id, 0), weight / (1 + position / 8)
                    )
                anchor = max(preferences, key=preferences.get)
                queries.append({
                    "id": next_id,
                    "session": len(queries),
                    "target": product_id,
                    "personalized": {
                        "candidates": [candidate for candidate in catalog if candidate != anchor],
                        "interactions": [[item, weight] for _, item, weight in recent],
                        "similarities": similarities.get(anchor, []),
                    },
                    "popular": {
                        "candidates": [candidate for candidate in catalog if candidate != anchor],
                        "interactions": [],
                        "similarities": [],
                    },
                })
                next_id += 1
            history.append((timestamp, product_id, event_type))

    return training_sessions, test_sessions, queries, popularity


def metric(predictions, queries, catalog):
    hits, ndcgs, covered_targets = [], [], 0
    recommended_products = set()
    eligible = 0
    for query, ranked in zip(queries, predictions, strict=True):
        target = query["target"]
        candidates = query["personalized"]["candidates"]
        if target not in candidates:
            hits.append(0)
            ndcgs.append(0)
            continue
        eligible += 1
        recommended_products.update(ranked)
        if target in ranked:
            rank = ranked.index(target)
            hits.append(1)
            ndcgs.append(1 / math.log2(rank + 2))
            covered_targets += 1
        else:
            hits.append(0)
            ndcgs.append(0)

    return {
        "hit_at_4": float(np.mean(hits)),
        "ndcg_at_4": float(np.mean(ndcgs)),
        "candidate_hit": eligible / len(queries),
        "hit_at_4_given_candidate": covered_targets / eligible if eligible else 0,
        "coverage_at_4": len(recommended_products) / len(catalog),
        "unique_recommended": len(recommended_products),
    }


def main():
    parser = argparse.ArgumentParser(description="Backtest the personalized home recommendation feed.")
    parser.add_argument("--data", type=Path, default=ROOT / "data" / "project-snapshot.json")
    parser.add_argument("--output", type=Path, default=ROOT / "results-home-personalization.json")
    args = parser.parse_args()
    data = json.loads(args.data.read_text(encoding="utf-8"))
    training, testing, queries, popularity = build_queries(data)
    sales = dict(popularity)
    for query in queries:
        for label in ("personalized", "popular"):
            query[label]["sales"] = sales
    print(f"Test sessions: {len(testing)}. Next-view queries: {len(queries)}.", flush=True)

    import subprocess
    import tempfile
    import shutil

    pnpm = shutil.which("pnpm")
    if not pnpm:
        raise RuntimeError("pnpm is required for the project recommendation service.")
    with tempfile.TemporaryDirectory() as temporary:
        input_path = Path(temporary) / "home-queries.jsonl"
        output_path = Path(temporary) / "home-rankings.json"
        with input_path.open("w", encoding="utf-8") as output:
            for query in queries:
                output.write(json.dumps({
                    "catalog": data["catalog"],
                    "sales": query["personalized"]["sales"],
                    "queries": [query["personalized"]],
                }) + "\n")
                output.write(json.dumps({
                    "catalog": data["catalog"],
                    "sales": query["popular"],
                    "queries": [query["popular"]],
                }) + "\n")
        subprocess.run([
            pnpm, "--filter", "@commerce/api", "exec", "tsx", str(ROOT / "storefront.ts"),
            str(input_path), str(output_path), str(K),
        ], cwd=ROOT.parent.parent, check=True)
        rankings = json.loads(output_path.read_text(encoding="utf-8"))["predictions"]

    personalized, popular_only = rankings[::2], rankings[1::2]
    report = {
        "task": "Home-feed next-view prediction using simulated session history",
        "sessions_total": len(training) + len(testing),
        "training_sessions_for_collaborative_similarity": len(training),
        "test_sessions": len(testing),
        "queries": len(queries),
        "catalog_products": len(data["catalog"]),
        "events": dict(Counter(event[2] for session in testing for event in session)),
        "history": "Last 30 events within 7 days, VIEW=1, ADD_TO_CART=3, PURCHASE=4",
        "ranking": "Existing recommendProducts function, limit=4",
        "comparison": [
            {"name": "Gợi ý cá nhân theo lịch sử phiên", **metric(personalized, queries, data["catalog"])},
            {"name": "Xếp hạng phổ biến, không dùng lịch sử cá nhân", **metric(popular_only, queries, data["catalog"])},
        ],
        "account_level_test": "Unavailable: simulation events have no authenticated user IDs.",
    }
    args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(report["comparison"], indent=2, ensure_ascii=True))


if __name__ == "__main__":
    main()
