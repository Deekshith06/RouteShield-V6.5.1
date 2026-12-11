"""Train V5.1 compact multilingual local intent classifier & export verified weights + checksums."""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, f1_score

ROOT = Path(__file__).resolve().parents[1]
DATASETS = ROOT / "ml-assistant" / "datasets"
ARTIFACT_OUT = ROOT / "frontend" / "public" / "models" / "routeshield-intent-clf-v5.json"
MANIFEST_OUT = ROOT / "data" / "v5" / "assistant_classifier_manifest.json"


def load_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def featurize_tokens(text: str) -> list[str]:
    clean = text.lower()
    words = [w for w in "".join(ch if ch.isalnum() or ch.isspace() else " " for ch in clean).split() if w]
    feats = list(words)
    feats.extend(f"{words[i]} {words[i + 1]}" for i in range(len(words) - 1))
    padded = f" {clean} "
    for n in (3, 4):
        feats.extend(f"char:{padded[i:i + n]}" for i in range(max(0, len(padded) - n + 1)))
    return feats


def main() -> None:
    t0 = time.perf_counter()
    train_rows = load_jsonl(DATASETS / "train_v51.jsonl")
    val_rows = load_jsonl(DATASETS / "val_v51.jsonl")
    orig_test_rows = load_jsonl(DATASETS / "test_locked.jsonl")
    v51_test_rows = load_jsonl(DATASETS / "test_v51_locked.jsonl")

    vec = TfidfVectorizer(
        tokenizer=featurize_tokens,
        token_pattern=None,
        lowercase=False,
        sublinear_tf=True,
        min_df=2,
        max_features=9000,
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

    X_orig = vec.transform([r["query"] for r in orig_test_rows])
    y_orig = [r["expected_tool"] for r in orig_test_rows]
    pred_orig = best_clf.predict(X_orig)
    orig_acc = float(accuracy_score(y_orig, pred_orig))
    orig_f1 = float(f1_score(y_orig, pred_orig, average="macro"))

    X_v51 = vec.transform([r["query"] for r in v51_test_rows])
    y_v51 = [r["expected_tool"] for r in v51_test_rows]
    pred_v51 = best_clf.predict(X_v51)
    v51_acc = float(accuracy_score(y_v51, pred_v51))
    v51_f1 = float(f1_score(y_v51, pred_v51, average="macro"))

    vocab = {k: int(v) for k, v in vec.vocabulary_.items()}
    ordered_vocab = dict(sorted(vocab.items(), key=lambda kv: kv[1]))
    metrics = {
        "best_c": best_c,
        "val_v51_macro_f1": round(float(best_val), 4),
        "test_locked_accuracy": round(orig_acc, 4),
        "test_locked_macro_f1": round(orig_f1, 4),
        "test_v51_locked_accuracy": round(v51_acc, 4),
        "test_v51_locked_macro_f1": round(v51_f1, 4),
        "train_v51_rows": len(train_rows),
        "val_v51_rows": len(val_rows),
        "test_locked_rows": len(orig_test_rows),
        "test_v51_locked_rows": len(v51_test_rows),
        "train_sec": round(time.perf_counter() - t0, 2),
    }
    artifact = {
        "version": "5.1",
        "model_name": "routeshield-tfidf-logreg-intent-v5.1",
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
                "classification_report_v51_locked": classification_report(y_v51, pred_v51, output_dict=True),
                "classification_report_test_locked": classification_report(y_orig, pred_orig, output_dict=True),
                **metrics,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    print(json.dumps({"size_bytes": len(raw_bytes), "sha256": sha, **metrics}, indent=2))


if __name__ == "__main__":
    main()
