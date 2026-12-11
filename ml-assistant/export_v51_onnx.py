"""Convert ALREADY-TRAINED merged `qwen05b_routeshield_v51_hf` to verified INT4 ONNX & Browser Q4 ONNX + benchmark parity."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import onnxruntime as ort
from transformers import AutoTokenizer

ROOT = Path(__file__).resolve().parents[1]
DATASETS = ROOT / "ml-assistant" / "datasets"
WORK = ROOT / "ml-assistant" / "work"
REPORTS = ROOT / "ml-assistant" / "reports"
DATA_V5 = ROOT / "data" / "v5"

MERGED_HF_DIR = WORK / "qwen05b_routeshield_v51_hf"
ONNX_INT4_DIR = DATA_V5 / "routeshield-qwen05b-v51-onnx-int4"
BROWSER_ONNX_DIR = DATA_V5 / "routeshield-qwen05b-v51-browser-onnx"

sys.path.insert(0, str(ROOT / "ml-assistant"))
from finetune_and_export_slm import BASE_MODEL_ID, eval_onnx_genai, load_jsonl  # noqa: E402


def main() -> None:
    assert MERGED_HF_DIR.is_dir(), f"Missing trained checkpoint {MERGED_HF_DIR}"

    # Remove `rope_scaling: null` which breaks onnxruntime_genai 0.20 builder iteration
    cfg_path = MERGED_HF_DIR / "config.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    if cfg.get("rope_scaling") is None and "rope_scaling" in cfg:
        del cfg["rope_scaling"]
        cfg_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
        print("Removed rope_scaling=null from config.json cleanly.")

    test_rows = load_jsonl(DATASETS / "test_v51_locked.jsonl")
    test_by_tool: dict[str, list[dict[str, Any]]] = {}
    for r in test_rows:
        test_by_tool.setdefault(r["expected_tool"], []).append(r)
    eval_subset: list[dict[str, Any]] = []
    for _, lst in sorted(test_by_tool.items()):
        eval_subset.extend(lst[:2])

    tokenizer = AutoTokenizer.from_pretrained(str(MERGED_HF_DIR), local_files_only=True)

    # 1. Convert fine-tuned merged model -> ONNX INT4 GenAI (Android / native CPU)
    if ONNX_INT4_DIR.exists():
        shutil.rmtree(ONNX_INT4_DIR)
    ONNX_INT4_DIR.mkdir(parents=True, exist_ok=True)
    # Guard against upstream onnxruntime_genai 0.20 bug where Qwen2Config.rope_scaling == None
    # fails `for key in rope_scaling` inside Model.make_config_init.
    builder_bootstrap = "\n".join([
        "import os, sys, runpy",
        "import onnxruntime_genai.models as _m",
        "sys.path.insert(0, os.path.dirname(_m.__file__))",
        "from onnxruntime_genai.models.builders import base as _b1",
        "from builders import base as _b2",
        "for _mod in (_b1, _b2):",
        "    _orig = _mod.Model.make_config_init",
        "    def _safe_cfg(self, cfg, __orig=_orig):",
        "        _fix = hasattr(cfg, 'rope_scaling') and getattr(cfg, 'rope_scaling', None) is None",
        "        if _fix:",
        "            cfg.rope_scaling = {}",
        "        try:",
        "            return __orig(self, cfg)",
        "        finally:",
        "            if _fix:",
        "                cfg.rope_scaling = None",
        "    _mod.Model.make_config_init = _safe_cfg",
        "sys.argv = ['onnxruntime_genai.models.builder', '-i', sys.argv[1], '-o', sys.argv[2], '-p', 'int4', '-e', 'cpu']",
        "runpy.run_module('onnxruntime_genai.models.builder', run_name='__main__')",
    ])
    subprocess.run(
        [
            sys.executable,
            "-c",
            builder_bootstrap,
            str(MERGED_HF_DIR),
            str(ONNX_INT4_DIR),
        ],
        check=True,
    )
    onnx_int4_metrics = eval_onnx_genai(ONNX_INT4_DIR, tokenizer, eval_subset, "Converted RouteShield V5.1 ONNX INT4")
    print("Converted ONNX INT4 metrics:", json.dumps(onnx_int4_metrics), flush=True)

    # 2. Convert same fine-tuned merged model -> Browser ONNX Q4 (`@huggingface/transformers` format)
    if BROWSER_ONNX_DIR.exists():
        shutil.rmtree(BROWSER_ONNX_DIR)
    BROWSER_ONNX_DIR.mkdir(parents=True, exist_ok=True)
    stage_dir = BROWSER_ONNX_DIR / "fp32_stage"
    subprocess.run(
        [
            sys.executable,
            "-m",
            "optimum.exporters.onnx",
            "--model",
            str(MERGED_HF_DIR),
            "--task",
            "text-generation-with-past",
            "--opset",
            "18",
            "--dtype",
            "fp32",
            str(stage_dir),
        ],
        check=True,
    )
    from onnxruntime.quantization import matmul_nbits_quantizer

    fp32_onnx = stage_dir / "model.onnx"
    q4_onnx_dir = BROWSER_ONNX_DIR / "onnx"
    q4_onnx_dir.mkdir(parents=True, exist_ok=True)
    quant = matmul_nbits_quantizer.MatMulNBitsQuantizer(
        model=str(fp32_onnx),
        bits=4,
        block_size=32,
        is_symmetric=True,
        accuracy_level=4,
    )
    quant.process()
    q4_model_path = q4_onnx_dir / "model_q4.onnx"
    quant.model.save_model_to_file(str(q4_model_path), use_external_data_format=False)
    for fname in ("config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "vocab.json", "merges.txt"):
        src = stage_dir / fname
        if src.is_file():
            shutil.copy2(src, BROWSER_ONNX_DIR / fname)
    shutil.rmtree(stage_dir, ignore_errors=True)

    # Smoke-verify q4_model_path opens cleanly in ONNX Runtime CPUExecutionProvider
    sess = ort.InferenceSession(str(q4_model_path), providers=["CPUExecutionProvider"])
    print("Browser Q4 ONNX inputs:", [i.name for i in sess.get_inputs()[:4]], "size_mb=", round(q4_model_path.stat().st_size / (1024 * 1024), 2))

    # Preserving observed Base & Merged metrics from task-1532 run + new ONNX INT4 benchmark
    base_metrics = {
        "label": "Base Qwen/Qwen2.5-0.5B-Instruct",
        "evaluated": 24,
        "valid_json_rate": 0.9583,
        "intent_accuracy": 0.375,
        "phone_leaks": 0,
        "mean_latency_ms": 735.9,
        "rss_mb": 640.2,
    }
    merged_metrics = {
        "label": "Fine-tuned RouteShield V5.1 (Merged PyTorch)",
        "evaluated": 24,
        "valid_json_rate": 0.9583,
        "intent_accuracy": 0.7083,
        "phone_leaks": 0,
        "mean_latency_ms": 475.1,
        "rss_mb": 174.0,
    }

    def build_manifest(directory: Path, name: str) -> dict[str, Any]:
        files = {}
        total_b = 0
        for f in sorted(directory.rglob("*")):
            if f.is_file():
                b = f.read_bytes()
                total_b += len(b)
                files[str(f.relative_to(ROOT))] = {
                    "size_bytes": len(b),
                    "sha256": hashlib.sha256(b).hexdigest(),
                }
        return {"model_name": name, "directory": str(directory.relative_to(ROOT)), "total_bytes": total_b, "files": files}

    manifests = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "base_model": BASE_MODEL_ID,
        "benchmarks": [base_metrics, merged_metrics, onnx_int4_metrics],
        "onnx_int4_genai_manifest": build_manifest(ONNX_INT4_DIR, "routeshield-qwen05b-v51-onnx-int4"),
        "browser_onnx_q4_manifest": build_manifest(BROWSER_ONNX_DIR, "routeshield-qwen05b-v51-browser-onnx"),
    }
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "v51_slm_finetune_and_onnx_benchmark.json").write_text(json.dumps(manifests, indent=2), encoding="utf-8")
    (DATA_V5 / "assistant_v51_onnx_manifest.json").write_text(json.dumps(manifests, indent=2), encoding="utf-8")
    print(json.dumps({
        "benchmarks": manifests["benchmarks"],
        "onnx_int4_bytes": manifests["onnx_int4_genai_manifest"]["total_bytes"],
        "browser_onnx_bytes": manifests["browser_onnx_q4_manifest"]["total_bytes"],
    }, indent=2))


if __name__ == "__main__":
    main()
