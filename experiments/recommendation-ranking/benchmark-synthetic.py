import argparse
import json
import math
import subprocess
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from time import perf_counter

import lightgbm as lgb
import numpy as np
import xgboost as xgb

from compare import K, ROOT, Samples, evaluate, ranked_predictions


SEED = 20261214
THREADS = 4
ROUNDS = 120
PRODUCTS = 180
USERS = 600
DAYS = 180
WEIGHTS = {"VIEW": 1, "ADD_TO_CART": 3, "PURCHASE": 4}
HOT_FEATURES = [
    "views_7d", "cart_adds_7d", "purchases_7d", "distinct_sessions_7d",
    "views_30d", "cart_adds_30d", "purchases_30d", "distinct_sessions_30d",
    "recent_momentum", "category_views_7d", "category_views_30d",
]
PERSONAL_FEATURES = [
    "personal_views", "personal_cart_adds", "personal_purchases",
    "personal_preference_weight", "hours_since_personal_event",
    "category_affinity", "category_match_anchor", "tag_overlap_anchor",
    "personal_pair_cosine", "global_views_7d", "global_cart_adds_7d",
    "global_purchases_7d", "stock", "price_similarity_anchor",
]
EVENT_TYPES = ("VIEW", "VIEW", "VIEW", "ADD_TO_CART", "PURCHASE")


def generate_data():
    rng = np.random.default_rng(SEED)
    catalog = {}
    categories = 30
    for item in range(PRODUCTS):
        category = item % categories
        style = (item // categories) % 4
        tag = f"tag-{item % 20}"
        catalog[str(item)] = {
            "category": category,
            "style": style,
            "tag": tag,
            "price": int(200_000 + (item * 97_531) % 2_800_000),
            "stock": int(1 + item % 8),
            "description": f"category-{category} style-{style} {tag} home product",
        }

    user_preferences = {}
    user_last_category = {}
    sessions = []
    first_day = datetime(2026, 1, 1, tzinfo=timezone.utc)
    for user in range(USERS):
        favorite = user % categories
        secondary = (favorite + 1 + user % 4) % categories
        user_preferences[user] = (favorite, secondary)
        user_last_category[user] = favorite
        session_days = sorted(rng.choice(DAYS, size=10, replace=False).tolist())
        for visit_number, day in enumerate(session_days):
            timestamp = first_day + timedelta(days=int(day), minutes=user % 1440)
            # A shared trend changes over time, while each visitor retains a stable preference.
            trend = (int(day) // 15 + user % 3) % categories
            dominant = favorite if rng.random() < 0.72 else secondary
            if rng.random() < 0.18:
                dominant = trend
            length = int(rng.integers(3, 7))
            available = [item for item in range(PRODUCTS) if catalog[str(item)]["category"] == dominant]
            items = rng.choice(available, size=min(length, len(available)), replace=False).tolist()
            events = []
            event_time = int(timestamp.timestamp() * 1000)
            for position, item in enumerate(items):
                kind = EVENT_TYPES[int(rng.choice(len(EVENT_TYPES), p=[0.55, 0.15, 0.10, 0.13, 0.07]))]
                events.append((event_time + position * 5 * 60_000, str(item), kind))
            # A returning visitor often continues shopping from a previously viewed category.
            if visit_number > 0 and rng.random() < 0.35:
                previous = user_last_category[user]
                item = int(rng.choice([i for i in range(PRODUCTS) if catalog[str(i)]["category"] == previous]))
                events.append((event_time + len(items) * 5 * 60_000, str(item), "VIEW"))
            events.sort()
            user_last_category[user] = dominant
            sessions.append({"user": user, "events": events})
    sessions.sort(key=lambda session: session["events"][0][0])
    return catalog, sessions, user_preferences


def category_counts(catalog, counts):
    result = Counter()
    for item, amount in counts.items():
        result[catalog[item]["category"]] += amount
    return result


def similarity_snapshots(training_sessions, start_ms, cutoff_ms):
    baskets = sorted(
        (max(timestamp for timestamp, _, _ in session), {item for _, item, _ in session})
        for session in training_sessions
    )
    item_counts = Counter()
    pair_counts = defaultdict(Counter)
    snapshots = {}
    next_basket = 0
    for day in range(DAYS):
        day_start = start_ms + day * 86_400_000
        while next_basket < len(baskets) and baskets[next_basket][0] < min(day_start, cutoff_ms):
            _, items = baskets[next_basket]
            if len(items) > 1:
                item_counts.update(items)
                for item in items:
                    pair_counts[item].update(items - {item})
            next_basket += 1
        snapshots[day] = {
            item: {other: count / math.sqrt(item_counts[item] * item_counts[other])
                   for other, count in related.items()}
            for item, related in pair_counts.items()
        }
    return snapshots


def event_window(events, before_ms, days):
    start = before_ms - days * 86_400_000
    return [event for event in events if start <= event[0] < before_ms]


def make_hot_features(catalog, events, before_ms, account_sessions):
    recent7 = event_window(events, before_ms, 7)
    recent30 = event_window(events, before_ms, 30)
    counts7 = Counter((item, kind) for _, item, kind in recent7)
    counts30 = Counter((item, kind) for _, item, kind in recent30)
    sessions7 = defaultdict(set)
    sessions30 = defaultdict(set)
    for session in account_sessions:
        for timestamp, item, kind in session["events"]:
            if kind in ("VIEW", "ADD_TO_CART"):
                if before_ms - 7 * 86_400_000 <= timestamp < before_ms:
                    sessions7[item].add(session["user"])
                if before_ms - 30 * 86_400_000 <= timestamp < before_ms:
                    sessions30[item].add(session["user"])
    cat7 = category_counts(catalog, Counter({item: sum(counts7[item, kind] for kind in WEIGHTS) for item in catalog}))
    cat30 = category_counts(catalog, Counter({item: sum(counts30[item, kind] for kind in WEIGHTS) for item in catalog}))
    rows = []
    current7 = Counter()
    current30 = Counter()
    for item in catalog:
        current7[item] = sum(counts7[item, kind] * WEIGHTS[kind] for kind in WEIGHTS)
        current30[item] = sum(counts30[item, kind] * WEIGHTS[kind] for kind in WEIGHTS)
    for item in sorted(catalog):
        product = catalog[item]
        rows.append([
            counts7[item, "VIEW"], counts7[item, "ADD_TO_CART"], counts7[item, "PURCHASE"], len(sessions7[item]),
            counts30[item, "VIEW"], counts30[item, "ADD_TO_CART"], counts30[item, "PURCHASE"], len(sessions30[item]),
            current7[item] - current30[item] / 4,
            cat7[product["category"]], cat30[product["category"]],
        ])
    return rows, current7


def hot_query_rows(catalog, events, before_ms, target_events, account_sessions):
    rows, current = make_hot_features(catalog, events, before_ms, account_sessions)
    candidate_ids = sorted(catalog)
    labels_count = Counter(item for _, item, _ in target_events)
    labels = [labels_count[item] for item in candidate_ids]
    # Mirror the deployed trending endpoint: within each session, use the stronger VIEW/ADD_TO_CART
    # signal once, then add delivered-purchase quantity with a factor of five.
    account_signals = defaultdict(dict)
    delivered_purchases = Counter()
    for session in account_sessions:
        account = session["user"]
        item_signals = {}
        for timestamp, item, kind in session["events"]:
            if before_ms - 30 * 86_400_000 <= timestamp < before_ms:
                if kind in ("VIEW", "ADD_TO_CART"):
                    item_signals[item] = max(item_signals.get(item, 0), 3 if kind == "ADD_TO_CART" else 1)
                elif kind == "PURCHASE":
                    delivered_purchases[account, item] += 1
        for item, score in item_signals.items():
            account_signals[account][item] = max(account_signals[account].get(item, 0), score)
    session_scores = Counter()
    for account, item_signals in account_signals.items():
        session_scores.update(item_signals)
        for item in catalog:
            session_scores[item] += delivered_purchases[account, item] * 5
    project_scores = [session_scores[item] for item in candidate_ids]
    return candidate_ids, rows, labels, project_scores, current


def collect_hot(catalog, sessions, split_day):
    all_events = [(ts, item, kind) for session in sessions for ts, item, kind in session["events"]]
    all_events.sort()
    start = min(ts for ts, _, _ in all_events)
    split = start + split_day * 86_400_000
    train = Samples()
    test = Samples()
    test_features = []
    test_project_scores = []
    test_dates = []
    for day in range(30, DAYS):
        before = start + day * 86_400_000
        target = [event for event in all_events if before <= event[0] < before + 86_400_000]
        history = [event for event in all_events if event[0] < before]
        candidates, rows, labels, project_scores, _ = hot_query_rows(catalog, history, before, target, sessions)
        if before < split:
            train.add(rows, labels)
        else:
            next_day_counts = Counter(item for _, item, _ in target)
            relevant = set(sorted(next_day_counts, key=lambda item: (-next_day_counts[item], item))[:K])
            test.add(rows, labels, (candidates, relevant))
            test_features.extend(rows)
            test_project_scores.append(project_scores)
            test_dates.append(datetime.fromtimestamp(before / 1000, timezone.utc).date().isoformat())
    return train, test, test_project_scores, test_dates, split


def personalized_rows(catalog, anchor, interactions, global_counts, pair_table, category_affinity, now_ms):
    weights = {}
    for position, (timestamp, item, kind) in enumerate(reversed(interactions[-30:])):
        weights[item] = max(weights.get(item, 0), WEIGHTS[kind] / (1 + position / 8))
    anchor_data = catalog[anchor]
    rows = []
    candidates = sorted(set(catalog) - {anchor})
    total_events = Counter(item for _, item, _ in interactions)
    personal_types = Counter((item, kind) for _, item, kind in interactions)
    latest = {}
    for timestamp, item, _ in interactions:
        latest[item] = timestamp
    for item in candidates:
        product = catalog[item]
        days_global = global_counts[item]
        hours_since = (now_ms - latest[item]) / 3_600_000 if item in latest else 24 * 30
        rows.append([
            personal_types[item, "VIEW"], personal_types[item, "ADD_TO_CART"], personal_types[item, "PURCHASE"],
            weights.get(item, 0), min(hours_since, 720), category_affinity[product["category"]],
            int(product["category"] == anchor_data["category"]),
            int(product["tag"] == anchor_data["tag"]), pair_table.get(anchor, {}).get(item, 0),
            days_global["VIEW"], days_global["ADD_TO_CART"], days_global["PURCHASE"],
            product["stock"], min(product["price"], anchor_data["price"]) / max(product["price"], anchor_data["price"]),
        ])
    return candidates, rows, weights


def collect_personal(catalog, sessions, split_day, training_sessions):
    start = min(event[0] for session in sessions for event in session["events"])
    cutoff = start + split_day * 86_400_000
    all_events = sorted((ts, session["user"], item, kind) for session in sessions for ts, item, kind in session["events"])
    pair_snapshots = similarity_snapshots(training_sessions, start, cutoff)
    user_history = defaultdict(list)
    train = Samples()
    test = Samples()
    test_project = []
    test_queries = []
    global_history = []
    current_day = None
    global_counts_by_day = {}
    for timestamp, user, item, kind in all_events:
        day = timestamp // 86_400_000
        if day != current_day:
            current_day = day
            window = [event for event in global_history if timestamp - 7 * 86_400_000 <= event[0] < timestamp]
            counts = defaultdict(Counter)
            for _, _, seen_item, seen_kind in window:
                counts[seen_item][seen_kind] += 1
            global_counts_by_day[day] = counts
        history = user_history[user]
        if history and kind == "VIEW":
            recent = [event for event in history if event[0] >= timestamp - 7 * 86_400_000][-30:]
            if recent:
                anchor = max(recent, key=lambda event: WEIGHTS[event[2]])[1]
                affinity = Counter()
                for _, seen_item, seen_kind in recent:
                    affinity[catalog[seen_item]["category"]] += WEIGHTS[seen_kind]
                pair_table = pair_snapshots.get((timestamp - start) // 86_400_000, {})
                candidates, rows, weights = personalized_rows(catalog, anchor, recent, global_counts_by_day[day], pair_table, affinity, timestamp)
                labels = [int(candidate == item) for candidate in candidates]
                is_test = timestamp >= cutoff
                if not is_test or any(labels):
                    target = ({item} if item in candidates else set())
                    if is_test:
                        test.add(rows, labels, (candidates, target))
                        test_queries.append({
                            "candidates": candidates,
                            "interactions": [[seen_item, WEIGHTS[seen_kind]] for _, seen_item, seen_kind in reversed(recent)],
                            "similarities": [[related, score] for related, score in pair_table.get(anchor, {}).items()],
                        })
                    else:
                        if any(labels):
                            train.add(rows, labels)
                if is_test:
                    # Same personalized preference and product candidate set for the current ranker.
                    project_scores = [0.0] * len(candidates)
                    test_project.append((candidates, project_scores))
        history.append((timestamp, item, kind))
        global_history.append((timestamp, user, item, kind))
    return train, test, test_queries, test_project, cutoff


def train_tree_models(train, test):
    x_train, y_train = train.arrays()
    x_test, _ = test.arrays()
    models = [
        ("XGBoost", xgb.__version__, xgb.XGBRanker(
            objective="rank:ndcg", tree_method="hist", lambdarank_pair_method="topk",
            lambdarank_num_pair_per_sample=5, max_depth=5, n_estimators=ROUNDS,
            learning_rate=0.075, random_state=SEED, n_jobs=THREADS,
        )),
        ("LightGBM", lgb.__version__, lgb.LGBMRanker(
            objective="lambdarank", lambdarank_truncation_level=5, max_depth=5,
            num_leaves=31, n_estimators=ROUNDS, learning_rate=0.075,
            random_state=SEED, n_jobs=THREADS, deterministic=True, force_col_wise=True, verbosity=-1,
        )),
    ]
    output = []
    for name, version, model in models:
        started = perf_counter()
        model.fit(x_train, y_train, group=train.group_sizes)
        fit_time = perf_counter() - started
        started = perf_counter()
        scores = model.booster_.predict(x_test, num_threads=THREADS) if name == "LightGBM" else model.predict(x_test)
        predict_time = perf_counter() - started
        output.append((name, version, scores, round(fit_time, 3), round(predict_time, 3)))
    return output


def evaluate_hot(test, project_scores, dataset):
    candidate_catalog = {item for candidates, _ in test.cases for item in candidates}
    report = []
    project_predictions = []
    for scores in project_scores:
        offset = np.argsort(-np.asarray(scores), kind="stable")[:K]
        project_predictions.append([test.cases[len(project_predictions)][0][index] for index in offset])
    report.append({"name": "Mô hình project · Đang hot", **evaluate(project_predictions, test.cases, candidate_catalog), "train_seconds": None})
    for name, version, scores, train_seconds, predict_seconds in train_tree_models(dataset[0], test):
        predictions = list(ranked_predictions(scores, test.cases))
        report.append({"name": name, "version": version, **evaluate(predictions, test.cases, candidate_catalog), "train_seconds": train_seconds, "predict_seconds": predict_seconds})
    return report


def run_storefront(catalog, queries):
    pnpm = __import__("shutil").which("pnpm")
    if not pnpm:
        raise RuntimeError("pnpm is required to evaluate the project storefront ranker")
    catalog_snapshot = {
        item: [
            value["description"], value["price"], f"category-{value['category']}",
            f"room-{value['category'] % 4}", f"style-{value['style']}", value["stock"],
            [["companion_tags", [value["tag"], f"category-{value['category']}"]]],
        ]
        for item, value in catalog.items()
    }
    with tempfile.TemporaryDirectory() as temporary:
        input_path = Path(temporary) / "synthetic-queries.jsonl"
        output_path = Path(temporary) / "synthetic-rankings.json"
        with input_path.open("w", encoding="utf-8") as stream:
            for query in queries:
                stream.write(json.dumps({"catalog": catalog_snapshot, "sales": {}, "queries": [query]}) + "\n")
        subprocess.run([
            pnpm, "--filter", "@commerce/api", "exec", "tsx", str(ROOT / "storefront.ts"),
            str(input_path), str(output_path), str(K),
        ], cwd=ROOT.parent.parent, check=True)
        return json.loads(output_path.read_text(encoding="utf-8"))


def main():
    parser = argparse.ArgumentParser(description="Compare the storefront model, XGBoost and LightGBM on deterministic synthetic global and personal recommendation tasks.")
    parser.add_argument("--output", type=Path, default=ROOT / "results-synthetic.json")
    args = parser.parse_args()
    catalog, sessions, _ = generate_data()
    start = min(event[0] for session in sessions for event in session["events"])
    split_day = 126
    train_sessions = [session["events"] for session in sessions if session["events"][0][0] < start + split_day * 86_400_000]

    hot_train, hot_test, hot_project, hot_dates, hot_cutoff = collect_hot(catalog, sessions, split_day)
    hot_models = evaluate_hot(hot_test, hot_project, (hot_train, hot_test))

    personal_train, personal_test, personal_queries, _, personal_cutoff = collect_personal(catalog, sessions, split_day, train_sessions)
    storefront_output = run_storefront(catalog, personal_queries)
    candidate_catalog = {item for candidates, _ in personal_test.cases for item in candidates}
    personal_models = [{
        "name": "Mô hình project · Gợi ý cho bạn",
        **evaluate(storefront_output["predictions"], personal_test.cases, candidate_catalog),
        "train_seconds": None,
        "predict_seconds": storefront_output["predict_seconds"],
    }]
    for name, version, scores, fit_time, predict_time in train_tree_models(personal_train, personal_test):
        personal_models.append({
            "name": name, "version": version,
            **evaluate(ranked_predictions(scores, personal_test.cases), personal_test.cases, candidate_catalog),
            "train_seconds": fit_time, "predict_seconds": predict_time,
        })

    first_ms = start
    report = {
        "dataset": "Dữ liệu mô phỏng xác định, seed 20261214",
        "purpose": "So sánh hai mục tiêu gợi ý trên cùng catalog và cùng tập kiểm tra; không đại diện khách hàng thật.",
        "generation": {
            "products": len(catalog), "accounts": USERS, "sessions": len(sessions),
            "days": DAYS, "training_cutoff_day": split_day,
            "train_sessions": len(train_sessions),
            "test_sessions": len(sessions) - len(train_sessions),
            "session_behaviors": ["VIEW", "ADD_TO_CART", "PURCHASE"],
            "account_preferences": "Mỗi tài khoản có hai nhóm ngành hàng ưa thích ổn định; xu hướng chung thay đổi mỗi 15 ngày; hành vi có nhiễu ngẫu nhiên.",
            "catalog_generation": "30 categories, 4 styles, 20 tags, varied price and stock.",
            "split": "Chronological: first 63 days for training, remaining 27 days for testing. No future test events are used as features.",
            "seed": SEED,
        },
        "protocol": {
            "top_k": K,
            "metrics": "Hit@5, Recall@5, NDCG@5 and catalog coverage@5. Hot relevance is the five most interacted-with products on the following day. Personal relevance is the next viewed product.",
            "trees": "XGBoost rank:ndcg and LightGBM lambdarank, same candidate rows, labels, features per task, 120 trees, max depth 5, seed fixed.",
            "project_hot": "Deployed /trending aggregation rule: per-session max VIEW/ADD_TO_CART signal plus purchase quantity weighted by five, over trailing 30 days.",
            "project_personal": "Calls the existing recommendProducts implementation through storefront.ts with same catalog and candidate exclusion as other rankers.",
            "hot_features": HOT_FEATURES,
            "personal_features": PERSONAL_FEATURES,
        },
        "hot": {
            "training_day_queries": len(hot_train.group_sizes),
            "test_days": hot_dates,
            "queries": len(hot_test.cases),
            "candidates_per_query": len(catalog),
            "test_start": datetime.fromtimestamp((first_ms + split_day * 86_400_000) / 1000, timezone.utc).date().isoformat(),
            "models": hot_models,
        },
        "personalized": {
            "training_queries": len(personal_train.group_sizes),
            "test_queries": len(personal_test.cases),
            "test_accounts": len({session["user"] for session in sessions if session["events"][0][0] >= personal_cutoff}),
            "candidate_catalog": len(candidate_catalog),
            "history": "Account-level events from prior sessions within 7 days; VIEW=1, ADD_TO_CART=3, PURCHASE=4; maximum 30 events.",
            "models": personal_models,
        },
        "limitations": [
            "Synthetic users have deliberately planted stable category preferences and time-varying global trends, with random noise. This provides known ground truth but may favor features that expose those patterns.",
            "Results compare ranking behavior under this controlled generator, not expected production performance.",
            "Hot evaluates daily global top-K against next-day aggregate interactions, while personalized evaluates next-view prediction per account query. The task labels differ by design.",
            "Hot has only 54 daily test queries. Treat small differences between models as preliminary and repeat with other seeds or real website activity before drawing a thesis conclusion.",
        ],
    }
    args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"hot": hot_models, "personalized": personal_models}, indent=2, ensure_ascii=True))


if __name__ == "__main__":
    main()
