import argparse
import hashlib
import json
import math
import re
import shutil
import subprocess
import tempfile
from collections import Counter, defaultdict, deque
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from time import perf_counter
from zipfile import ZipFile

import lightgbm as lgb
import numpy as np
import xgboost as xgb
from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parent
SEED = 42
THREADS = 4
ROUNDS = 120
K = 5
FEATURES = [
    "prior_invoices_with_item", "prior_customer_invoices_with_item",
    "days_since_customer_bought_item", "days_since_customer_last_order",
    "prior_customer_invoices", "previous_basket_size",
    "was_in_previous_basket", "best_cosine_to_previous_basket",
]


@dataclass
class Basket:
    customer: int
    time: datetime
    products: dict = field(default_factory=dict)
    quantities: Counter = field(default_factory=Counter)

    @property
    def day(self):
        return self.time.date()

    @property
    def items(self):
        return self.products.keys()


@dataclass
class History:
    counts: Counter = field(default_factory=Counter)
    last_purchase: dict = field(default_factory=dict)
    last_items: set = field(default_factory=set)
    last_day: date | None = None
    orders: int = 0


@dataclass
class Samples:
    features: list = field(default_factory=list)
    labels: list = field(default_factory=list)
    group_sizes: list = field(default_factory=list)
    cases: list = field(default_factory=list)

    def add(self, rows, labels, case=None):
        self.features.extend(rows)
        self.labels.extend(labels)
        self.group_sizes.append(len(labels))
        if case is not None:
            self.cases.append(case)

    def arrays(self):
        return np.asarray(self.features, dtype=np.float32), np.asarray(self.labels, dtype=np.int32)


def read_baskets(archive: Path):
    baskets = {}
    with ZipFile(archive) as data:
        workbook_path = next(name for name in data.namelist() if name.lower().endswith(".xlsx"))
        with data.open(workbook_path) as sheet:
            workbook = load_workbook(sheet, read_only=True, data_only=True)
            try:
                rows = workbook.active.values
                header = next(rows)
                indexes = [header.index(name) for name in
                           ("InvoiceNo", "StockCode", "Quantity", "InvoiceDate", "UnitPrice",
                            "CustomerID", "Description")]
                for row in rows:
                    invoice, item, quantity, time, price, customer, description = (row[index] for index in indexes)
                    item = str(item).upper().strip()
                    if (customer is None or time is None or str(invoice).upper().startswith("C")
                            or not quantity or quantity <= 0 or not price or price <= 0
                            or not re.fullmatch(r"\d{5}[A-Z]{0,3}", item)):
                        continue
                    basket = baskets.setdefault(str(invoice), Basket(int(customer), time))
                    basket.products.setdefault(item, [str(description or ""), max(1, round(price * 100))])
                    basket.quantities[item] += int(quantity)
            finally:
                workbook.close()
    return sorted(baskets.values(), key=lambda basket: basket.day)


def prepare(baskets, storefront_input):
    days = defaultdict(list)
    for basket in baskets:
        days[basket.day].append(basket)
    dates = sorted(days)
    if len(dates) < 2:
        raise ValueError("Need at least two distinct invoice dates.")
    test_start = dates[int(0.8 * len(dates))]
    train, test = Samples(), Samples()
    histories = defaultdict(History)
    popularity = Counter()
    pairs = defaultdict(Counter)
    catalog = {}
    sales = Counter()
    purchases = defaultdict(lambda: deque(maxlen=30))
    for day in dates:
        frequent = [item for item, _ in popularity.most_common(60)]
        if day == test_start:
            train_catalog = set(popularity)
            training_counts = popularity.copy()
            training_pairs = {item: counts.copy() for item, counts in pairs.items()}
        storefront_queries = []
        for basket in days[day]:
            history = histories[basket.customer]
            if history.last_day is None:
                continue

            # Each previous item votes for other products purchased with it on earlier days.
            cosines = {}
            neighbors = set()
            for anchor in sorted(history.last_items, key=lambda item: (-popularity[item], item))[:3]:
                related = {
                    item: count / math.sqrt(popularity[anchor] * popularity[item])
                    for item, count in pairs[anchor].items()
                }
                neighbors.update(sorted(related, key=lambda item: (-related[item], item))[:15])
                for item, score in related.items():
                    cosines[item] = max(cosines.get(item, 0), score)

            recent = sorted(history.last_purchase, key=lambda item: (-history.last_purchase[item].toordinal(), item))[:20]
            candidates = sorted(set(frequent).union(neighbors, recent))
            labels = [int(item in basket.items) for item in candidates]
            if day < test_start and (not any(labels) or all(labels)):
                continue
            rows = [
                [
                    popularity[item], history.counts[item],
                    (day - history.last_purchase[item]).days if item in history.last_purchase else -1,
                    (day - history.last_day).days, history.orders, len(history.last_items),
                    int(item in history.last_items), cosines.get(item, 0),
                ]
                for item in candidates
            ]
            if day < test_start:
                train.add(rows, labels)
            else:
                test.add(rows, labels, (candidates, set(basket.items)))
                events = [item for event_day, item in reversed(purchases[basket.customer])
                          if (day - event_day).days <= 7]
                anchor = events[0] if events else None
                neighbors = training_pairs.get(anchor, {})
                linked = [
                    [item, neighbors[item] / math.sqrt(training_counts[anchor] * training_counts[item])]
                    for item in candidates if item in neighbors
                ]
                if not linked and neighbors:
                    # The scorer also checks whether the anchor has any relationship, even outside the pool.
                    item = next(iter(neighbors))
                    linked.append([item, neighbors[item] / math.sqrt(training_counts[anchor] * training_counts[item])])
                storefront_queries.append({"candidates": candidates, "purchases": events, "similarities": linked})

        # Publish a day's invoices only after every prediction for the day is made.
        if storefront_queries:
            storefront_input.write(json.dumps({
                "catalog": catalog, "sales": sales, "queries": storefront_queries,
            }, ensure_ascii=False) + "\n")
        last_items_by_customer = defaultdict(set)
        for basket in days[day]:
            history = histories[basket.customer]
            items = sorted(basket.items)
            history.orders += 1
            history.counts.update(items)
            history.last_purchase.update(dict.fromkeys(items, day))
            last_items_by_customer[basket.customer].update(items)
            popularity.update(items)
            for anchor in items:
                pairs[anchor].update(item for item in items if item != anchor)
        for basket in sorted(days[day], key=lambda invoice: invoice.time):
            catalog.update(basket.products)
            sales.update(basket.quantities)
            purchases[basket.customer].extend((day, item) for item in sorted(basket.items, reverse=True))
        for customer, items in last_items_by_customer.items():
            history = histories[customer]
            history.last_day = day
            history.last_items = items
    return train, test, test_start, train_catalog


def ranked_predictions(scores, cases):
    offset = 0
    for candidates, _ in cases:
        end = offset + len(candidates)
        indexes = np.argsort(-scores[offset:end], kind="stable")[:K]
        yield [candidates[index] for index in indexes]
        offset = end


def evaluate(predictions, cases, candidate_catalog):
    hits, recall, ndcg = [], [], []
    recommended = set()
    for items, (candidates, relevant) in zip(predictions, cases, strict=True):
        if len(items) > K or len(set(items)) != len(items) or not set(items).issubset(candidates):
            raise ValueError("Invalid recommendations for a test query.")
        gains = [int(item in relevant) / math.log2(rank + 2) for rank, item in enumerate(items)]
        ideal = sum(1 / math.log2(rank + 2) for rank in range(min(K, len(relevant))))
        matched = len(relevant.intersection(items))
        hits.append(matched > 0)
        recall.append(matched / len(relevant))
        ndcg.append(sum(gains) / ideal)
        recommended.update(items)
    return {
        "hit_at_5": float(np.mean(hits)),
        "recall_at_5": float(np.mean(recall)),
        "ndcg_at_5": float(np.mean(ndcg)),
        "coverage_at_5": len(recommended) / len(candidate_catalog),
        "unique_recommended": len(recommended),
    }


def run_comparison(prepare_samples, output):
    pnpm = shutil.which("pnpm")
    if pnpm is None:
        raise RuntimeError("Install pnpm and the project dependencies to run the storefront ranker.")
    with tempfile.TemporaryDirectory() as temporary:
        storefront_input = Path(temporary) / "queries.jsonl"
        storefront_output = Path(temporary) / "ranking.json"
        with storefront_input.open("w", encoding="utf-8") as stream:
            train, test, train_catalog, dataset = prepare_samples(stream)
        if not train.group_sizes or not test.cases:
            raise ValueError("Need nonempty training and returning-customer test queries.")
        runner = ROOT / "storefront.ts"
        subprocess.run([pnpm, "--filter", "@commerce/api", "exec", "tsx", str(runner),
                        str(storefront_input), str(storefront_output), str(K)],
                       cwd=ROOT.parent.parent, check=True)
        storefront = json.loads(storefront_output.read_text(encoding="utf-8"))
    print(f"Prepared {len(train.group_sizes):,} training and {len(test.cases):,} test queries.", flush=True)
    x_train, y_train = train.arrays()
    x_test, _ = test.arrays()
    candidate_catalog = {item for candidates, _ in test.cases for item in candidates}
    max_recall = np.mean([len(relevant.intersection(candidates)) / len(relevant)
                          for candidates, relevant in test.cases])
    candidate_hit = np.mean([bool(relevant.intersection(candidates)) for candidates, relevant in test.cases])
    # Both rankers get the same features, binary labels, group boundaries and tree budget.
    models = [
        ("XGBoost", xgb.__version__, xgb.XGBRanker(
            objective="rank:ndcg", tree_method="hist", lambdarank_pair_method="topk",
            lambdarank_num_pair_per_sample=K, max_depth=5, n_estimators=ROUNDS,
            learning_rate=0.075, random_state=SEED, n_jobs=THREADS,
        )),
        ("LightGBM", lgb.__version__, lgb.LGBMRanker(
            objective="lambdarank", lambdarank_truncation_level=K, max_depth=5,
            num_leaves=31, n_estimators=ROUNDS, learning_rate=0.075,
            random_state=SEED, n_jobs=THREADS, deterministic=True, force_col_wise=True,
            verbosity=-1,
        )),
    ]
    report = {
        **dataset,
        "training_queries": len(train.group_sizes),
        "training_candidate_rows": len(x_train),
        "test_queries": len(test.cases),
        "test_candidate_rows": len(x_test),
        "test_candidate_catalog": len(candidate_catalog),
        "test_targets_missing_from_training_catalog": sum(
            len(relevant - train_catalog) for _, relevant in test.cases
        ),
        "test_targets": sum(len(relevant) for _, relevant in test.cases),
        "test_queries_with_candidate_hit": float(candidate_hit),
        "candidate_recall": float(max_recall),
        "seed": SEED,
        "rounds": ROUNDS,
        "threads": THREADS,
        "models": [{
            "name": "Hệ thống hiện tại",
            **evaluate(storefront["predictions"], test.cases, candidate_catalog),
            "train_seconds": None,
            "predict_seconds": storefront["predict_seconds"],
        }],
    }
    for name, version, model in models:
        start = perf_counter()
        model.fit(x_train, y_train, group=train.group_sizes)
        train_seconds = perf_counter() - start
        start = perf_counter()
        scores = (model.booster_.predict(x_test, num_threads=THREADS) if name == "LightGBM"
                  else model.predict(x_test))
        predict_seconds = perf_counter() - start
        metrics = evaluate(ranked_predictions(scores, test.cases), test.cases, candidate_catalog)
        report["models"].append({
            "name": name, "version": version, **metrics,
            "train_seconds": round(train_seconds, 3), "predict_seconds": round(predict_seconds, 3),
        })
        print(f"{name}: NDCG@{K} = {metrics['ndcg_at_5']:.4f}", flush=True)
    output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description="Compare the storefront ranker, XGBoost and LightGBM on UCI Online Retail.")
    parser.add_argument("--data", type=Path, default=ROOT / "data" / "online-retail.zip")
    parser.add_argument("--output", type=Path, default=ROOT / "results.json")
    args = parser.parse_args()
    with args.data.open("rb") as archive:
        digest = hashlib.file_digest(archive, "sha256").hexdigest()
    baskets = read_baskets(args.data)
    print(f"Read {len(baskets):,} eligible invoices.", flush=True)

    def prepare_uci(stream):
        train, test, cutoff, train_catalog = prepare(baskets, stream)
        return train, test, train_catalog, {
            "dataset": "UCI Online Retail",
            "sha256": digest,
            "first_invoice_day": baskets[0].day.isoformat(),
            "last_invoice_day": baskets[-1].day.isoformat(),
            "test_start": cutoff.isoformat(),
            "filtered_invoices": len(baskets),
            "filtered_customers": len({basket.customer for basket in baskets}),
            "features": FEATURES,
        }

    run_comparison(prepare_uci, args.output)


if __name__ == "__main__":
    main()
