"""Train V6 compact multilingual local intent classifier (including corridor weather) & export weights + checksums."""

from __future__ import annotations

import hashlib
import json
import sys
import time
from pathlib import Path

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, f1_score

ROOT = Path(__file__).resolve().parents[1]
DATASETS = ROOT / "ml-assistant" / "datasets"
ARTIFACT_OUT = ROOT / "frontend" / "public" / "models" / "routeshield-intent-clf-v5.json"
MANIFEST_OUT = ROOT / "data" / "v5" / "assistant_classifier_manifest.json"

sys.path.insert(0, str(ROOT / "ml-assistant"))
from train_v51_classifier import featurize_tokens, load_jsonl  # noqa: E402


def main() -> None:
    t0 = time.perf_counter()
    train_rows = load_jsonl(DATASETS / "train_v6.jsonl")
    val_rows = load_jsonl(DATASETS / "val_v6.jsonl")
    orig_test_rows = load_jsonl(DATASETS / "test_locked.jsonl")
    v51_test_rows = load_jsonl(DATASETS / "test_v51_locked.jsonl")
    v6_test_rows = load_jsonl(DATASETS / "test_v6_locked.jsonl")

    vec = TfidfVectorizer(
        tokenizer=featurize_tokens,
        token_pattern=None,
        lowercase=False,
        sublinear_tf=True,
        min_df=2,
        max_features=9200,
    )
    X_train = vec.fit_transform([r["query"] for r in train_rows])
    y_train = [r["expected_tool"] for r in train_rows]
    X_val = vec.transform([r["query"] for r in val_rows])
    y_val = [r["expected_tool"] for r in val_rows]

    best_c = 3.0
    best_val = -1.0
    best_clf = None
    for c_val in (1.0, 2.0, 3.0, 6.0):
        clf = LogisticRegression(C=c_val, max_iter=1500, class_weight="balanced", random_state=42)
        clf.fit(X_train, y_train)
        val_f1 = f1_score(y_val, clf.predict(X_val), average="macro")
        if val_f1 > best_val:
            best_val = val_f1
            best_c = c_val
            best_clf = clf

    assert best_clf is not None

    def score_split(rows: list[dict]) -> tuple[float, float, dict]:
        X = vec.transform([r["query"] for r in rows])
        y = [r["expected_tool"] for r in rows]
        pred = best_clf.predict(X)
        return (
            float(accuracy_score(y, pred)),
            float(f1_score(y, pred, average="macro")),
            classification_report(y, pred, output_dict=True),
        )

    orig_acc, orig_f1, orig_rep = score_split(orig_test_rows)
    v51_acc, v51_f1, v51_rep = score_split(v51_test_rows)
    v6_acc, v6_f1, v6_rep = score_split(v6_test_rows)

    vocab = {k: int(v) for k, v in vec.vocabulary_.items()}
    ordered_vocab = dict(sorted(vocab.items(), key=lambda kv: kv[1]))
    metrics = {
        "best_c": best_c,
        "val_v6_macro_f1": round(float(best_val), 4),
        "test_locked_accuracy": round(orig_acc, 4),
        "test_locked_macro_f1": round(orig_f1, 4),
        "test_v51_locked_accuracy": round(v51_acc, 4),
        "test_v51_locked_macro_f1": round(v51_f1, 4),
        "test_v6_locked_accuracy": round(v6_acc, 4),
        "test_v6_locked_macro_f1": round(v6_f1, 4),
        "train_v6_rows": len(train_rows),
        "val_v6_rows": len(val_rows),
        "test_locked_rows": len(orig_test_rows),
        "test_v51_locked_rows": len(v51_test_rows),
        "test_v6_locked_rows": len(v6_test_rows),
        "train_sec": round(time.perf_counter() - t0, 2),
    }
    artifact = {
        "version": "6.0",
        "model_name": "routeshield-tfidf-logreg-intent-v6",
        "labels": [str(lbl) for lbl in best_clf.classes_],
        "vocab": ordered_vocab,
        "idf": [round(float(x), 6) for x in vec.idf_],
        "weights": [[round(float(w), 6) for w in row] for row in best_clf.coef_],
        "bias": [round(float(b), 6) for b in best_clf.intercept_],
        "metrics": metrics,
    }
    ARTIFACT_OUT.parent.mkdir(parents=True, exist_ok=True)
    raw_bytes = json.dumps(artifact, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    ARTIFACT_OUT.write_bytes(raw_bytes)
    sha = hashlib.sha256(raw_bytes).hexdigest()

    MANIFEST_OUT.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_OUT.write_text(
        json.dumps(
            {
                "artifact_path": str(ARTIFACT_OUT.relative_to(ROOT)),
                "sha256": sha,
                "size_bytes": len(raw_bytes),
                "classification_report_v6_locked": v6_rep,
                "classification_report_v51_locked": v51_rep,
                "classification_report_test_locked": orig_rep,
                **metrics,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    print(json.dumps({"size_bytes": len(raw_bytes), "sha256": sha, **metrics}, indent=2))


if __name__ == "__main__":
    main()
