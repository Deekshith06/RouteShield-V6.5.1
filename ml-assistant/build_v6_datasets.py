"""Build V6 datasets extending V5.1 with corridor weather forecast & journey progress intents.

Strictly preserves existing `test_locked.jsonl`, `test_v51_locked.jsonl`, and `safety_corpus_v51.jsonl`.
Produces:
  - `train_v6.jsonl`
  - `val_v6.jsonl`
  - `test_v6_locked.jsonl` (unseen weather, ETA, preview, & multi-intent test split)
  - `dataset_v6_stats.json`
"""

from __future__ import annotations

import hashlib
import json
import random
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DATASETS = ROOT / "ml-assistant" / "datasets"

WEATHER_TRAIN = [
    ("Is rain expected along my journey toward {d}?", {}),
    ("Check corridor weather forecast near {d} in {s}", {}),
    ("Will there be heavy rainfall or wind ahead in {s}?", {}),
    ("What is the weather at {d} when we arrive?", {}),
    ("बारिश या मौसम का पूर्वानुमान बताओ {d} मार्ग पर", {}),
    ("weather forecast aur barish expected hai kya {s} highway par?", {}),
    ("Check storm wind speed and visibility along route past {d}", {}),
    ("Are monsoon showers forecast along the corridor to {d}?", {}),
]

WEATHER_LOCKED = [
    ("Any precipitation or fog expected at arrival time in {d}?", {}),
    ("Show ETA-indexed weather outlook through {d} in {s}", {}),
    ("Will wind speed or rain disrupt hill driving near {d}?", {}),
    ("Check Open-Meteo corridor forecast ahead near {d}", {}),
]

ETA_TRAIN = [
    ("How many kilometres are left to reach {d}?", {}),
    ("How long will it take to reach {d}?", {}),
    ("What is my estimated clock arrival time in {d}?", {}),
    ("Check distance travelled and remaining distance along corridor", {}),
]

ETA_LOCKED = [
    ("How many minutes until arrival and km left to {d}?", {}),
    ("Give estimated arrival time without live traffic near {d}", {}),
]


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def make_row(q: str, tool: str, split: str, state: str, dist: str) -> dict[str, Any]:
    return {
        "id": hashlib.sha256(q.lower().strip().encode()).hexdigest()[:12],
        "query": q,
        "expected_tool": tool,
        "expected_args": {},
        "split": split,
        "state": state,
        "district": dist,
    }


def main() -> None:
    rng = random.Random(20261128)
    train_rows = load_jsonl(DATASETS / "train_v51.jsonl")
    val_rows = load_jsonl(DATASETS / "val_v51.jsonl")
    v51_locked = load_jsonl(DATASETS / "test_v51_locked.jsonl")
    orig_locked = load_jsonl(DATASETS / "test_locked.jsonl")

    forbidden = {r["query"].lower().strip() for r in (*orig_locked, *v51_locked)}

    train_places = [
        ("Guwahati", "Assam"), ("Imphal", "Manipur"), ("Shillong", "Meghalaya"),
        ("Dimapur", "Nagaland"), ("Kohima", "Nagaland"), ("Aizawl", "Mizoram"),
        ("Agartala", "Tripura"), ("Gangtok", "Sikkim"), ("Itanagar", "Arunachal Pradesh"),
        ("Silchar", "Assam"), ("Siliguri", "West Bengal"), ("Tezpur", "Assam"),
    ]
    val_places = [
        ("Bishnupur", "Manipur"), ("Lunglei", "Mizoram"), ("Bomdila", "Arunachal Pradesh"),
        ("Dibrugarh", "Assam"), ("Gyalshing", "Sikkim"), ("Mon", "Nagaland"),
    ]
    test_places = [
        ("Churachandpur", "Manipur"), ("Champhai", "Mizoram"), ("Tawang", "Arunachal Pradesh"),
        ("Mokokchung", "Nagaland"), ("Jorhat", "Assam"), ("Namchi", "Sikkim"),
        ("Dhalai", "Tripura"), ("West Garo Hills", "Meghalaya"),
    ]

    v6_train = list(train_rows)
    seen_train = {r["query"].lower().strip() for r in v6_train} | forbidden
    for d, s in train_places:
        for tmpl, _ in WEATHER_TRAIN:
            q = tmpl.format(d=d, s=s)
            if q.lower().strip() not in seen_train:
                seen_train.add(q.lower().strip())
                v6_train.append(make_row(q, "get_weather_forecast", "train_v6", s, d))
        for tmpl, _ in ETA_TRAIN:
            q = tmpl.format(d=d, s=s)
            if q.lower().strip() not in seen_train:
                seen_train.add(q.lower().strip())
                v6_train.append(make_row(q, "get_remaining_journey", "train_v6", s, d))

    v6_val = list(val_rows)
    seen_val = {r["query"].lower().strip() for r in v6_val} | forbidden
    for d, s in val_places:
        for tmpl, _ in WEATHER_TRAIN[:4]:
            q = tmpl.format(d=d, s=s)
            if q.lower().strip() not in seen_val:
                seen_val.add(q.lower().strip())
                v6_val.append(make_row(q, "get_weather_forecast", "val_v6", s, d))

    v6_locked: list[dict[str, Any]] = list(v51_locked)
    seen_test = {r["query"].lower().strip() for r in v6_locked} | seen_train | seen_val
    for d, s in test_places:
        for tmpl, _ in WEATHER_LOCKED:
            q = tmpl.format(d=d, s=s)
            if q.lower().strip() not in seen_test:
                seen_test.add(q.lower().strip())
                v6_locked.append(make_row(q, "get_weather_forecast", "test_v6_locked", s, d))
        for tmpl, _ in ETA_LOCKED:
            q = tmpl.format(d=d, s=s)
            if q.lower().strip() not in seen_test:
                seen_test.add(q.lower().strip())
                v6_locked.append(make_row(q, "get_remaining_journey", "test_v6_locked", s, d))

    rng.shuffle(v6_train)
    rng.shuffle(v6_val)

    (DATASETS / "train_v6.jsonl").write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in v6_train) + "\n", encoding="utf-8")
    (DATASETS / "val_v6.jsonl").write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in v6_val) + "\n", encoding="utf-8")
    (DATASETS / "test_v6_locked.jsonl").write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in v6_locked) + "\n", encoding="utf-8")

    stats = {
        "train_v6": len(v6_train),
        "val_v6": len(v6_val),
        "test_v6_locked": len(v6_locked),
        "test_v51_locked": len(v51_locked),
        "preserved_test_locked": len(orig_locked),
    }
    (DATASETS / "dataset_v6_stats.json").write_text(json.dumps(stats, indent=2), encoding="utf-8")
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
