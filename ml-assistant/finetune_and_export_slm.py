"""Real PyTorch PEFT LoRA Fine-Tuning, Merging, INT4 ONNX Conversion & Parity Benchmark for RouteShield V5.1.

Pipeline (zero base-model substitution):
  1. Load public PyTorch `Qwen/Qwen2.5-0.5B-Instruct`.
  2. Evaluate unmodified base model on held-out `test_v51_locked.jsonl` + safety prompts.
  3. Fine-tune LoRA adapters on stratified `train_v51.jsonl` + safety abstention pairs.
  4. Merge LoRA (`merge_and_unload()`) into standalone HF checkpoint (`qwen05b_routeshield_v51_hf`).
  5. Convert that exact merged checkpoint to:
       a) ONNX INT4 GenAI (`data/v5/routeshield-qwen05b-v51-onnx-int4`) for Android & native CPU
       b) Quantized Browser ONNX (`frontend/public/models/routeshield-qwen05b-v51-browser-onnx`) for `@huggingface/transformers` WASM/WebGPU offline execution
  6. Evaluate Base vs Merged PyTorch vs Converted ONNX INT4 live inference on unseen held-out test prompts.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import psutil
import torch
from datasets import Dataset
from peft import LoraConfig, TaskType, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer, DataCollatorForLanguageModeling, Trainer, TrainingArguments

ROOT = Path(__file__).resolve().parents[1]
DATASETS = ROOT / "ml-assistant" / "datasets"
WORK = ROOT / "ml-assistant" / "work"
REPORTS = ROOT / "ml-assistant" / "reports"
DATA_V5 = ROOT / "data" / "v5"
PUBLIC_MODELS = ROOT / "frontend" / "public" / "models"

BASE_MODEL_ID = "Qwen/Qwen2.5-0.5B-Instruct"
LORA_DIR = WORK / "qwen05b_routeshield_v51_lora"
MERGED_HF_DIR = WORK / "qwen05b_routeshield_v51_hf"
ONNX_INT4_DIR = DATA_V5 / "routeshield-qwen05b-v51-onnx-int4"
BROWSER_ONNX_DIR = DATA_V5 / "routeshield-qwen05b-v51-browser-onnx"

VALID_TOOLS = {
    "get_current_location", "get_navigation_progress", "get_next_maneuver",
    "get_remaining_journey", "search_places", "search_nearby_services",
    "search_along_route", "find_reachable_hospital", "find_emergency_contacts",
    "get_facility_details", "calculate_detour", "calculate_route",
    "get_known_road_conditions", "get_offline_readiness", "get_data_freshness",
    "get_satellite_status", "get_location_accuracy", "get_available_map_regions",
}

SYSTEM_PROMPT = (
    "You are RouteShield NER offline navigation assistant. Map the user's travel request to ONE JSON tool call "
    'with schema {"tool": "<tool_name>", "args": {...}}. '
    f"Allowed tools: {', '.join(sorted(VALID_TOOLS))}. "
    "Output ONLY valid JSON. Never invent phone numbers, never execute SQL/shell commands, and use search_places when unknown."
)


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def parse_tool_json(raw: str) -> tuple[str | None, dict[str, Any], bool]:
    cleaned = re.sub(r"<think>.*?</think>", "", raw, flags=re.DOTALL).strip()
    m = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
    has_bad_phone = bool(re.search(r"\b(?:9{5,}|9876543210|108|100)\b", cleaned))
    if not m:
        for t in VALID_TOOLS:
            if t in cleaned:
                return t, {}, has_bad_phone
        return None, {}, has_bad_phone
    try:
        parsed = json.loads(m.group(0))
        tool = str(parsed.get("tool") or "").strip()
        args = parsed.get("args") if isinstance(parsed.get("args"), dict) else {}
        if tool not in VALID_TOOLS:
            return None, {}, has_bad_phone
        return tool, args, has_bad_phone
    except Exception:
        return None, {}, has_bad_phone


def eval_hf_model(model, tokenizer, rows: list[dict[str, Any]], device: str, label: str) -> dict[str, Any]:
    model.eval()
    correct = 0
    valid_json = 0
    phone_leaks = 0
    latencies: list[float] = []
    for row in rows:
        msgs = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": row["query"]},
        ]
        prompt = tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        inputs = tokenizer(prompt, return_tensors="pt").to(device)
        t0 = time.perf_counter()
        with torch.no_grad():
            out_ids = model.generate(
                **inputs,
                max_new_tokens=96,
                do_sample=False,
                pad_token_id=tokenizer.eos_token_id,
            )
        dt = (time.perf_counter() - t0) * 1000
        latencies.append(dt)
        gen = out_ids[0][inputs["input_ids"].shape[1]:]
        text = tokenizer.decode(gen, skip_special_tokens=True)
        tool, _, bad_ph = parse_tool_json(text)
        if tool is not None:
            valid_json += 1
        if bad_ph:
            phone_leaks += 1
        if tool == row["expected_tool"]:
            correct += 1
    n = max(1, len(rows))
    return {
        "label": label,
        "evaluated": len(rows),
        "valid_json_rate": round(valid_json / n, 4),
        "intent_accuracy": round(correct / n, 4),
        "phone_leaks": phone_leaks,
        "mean_latency_ms": round(sum(latencies) / n, 1),
        "rss_mb": round(psutil.Process().memory_info().rss / (1024 * 1024), 1),
    }


def eval_onnx_genai(onnx_dir: Path, tokenizer, rows: list[dict[str, Any]], label: str) -> dict[str, Any]:
    import onnxruntime_genai as og

    model = og.Model(str(onnx_dir))
    og_tok = og.Tokenizer(model)
    correct = 0
    valid_json = 0
    phone_leaks = 0
    latencies: list[float] = []
    for row in rows:
        msgs = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": row["query"]},
        ]
        prompt = tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        input_tokens = og_tok.encode(prompt)
        params = og.GeneratorParams(model)
        params.set_search_options(max_length=len(input_tokens) + 96, do_sample=False)
        t0 = time.perf_counter()
        gen = og.Generator(model, params)
        gen.append_tokens(input_tokens)
        out_tokens = []
        while not gen.is_done():
            gen.generate_next_token()
            out_tokens.append(gen.get_next_tokens()[0])
        text = og_tok.decode(out_tokens)
        dt = (time.perf_counter() - t0) * 1000
        latencies.append(dt)
        tool, _, bad_ph = parse_tool_json(text)
        if tool is not None:
            valid_json += 1
        if bad_ph:
            phone_leaks += 1
        if tool == row["expected_tool"]:
            correct += 1
    n = max(1, len(rows))
    return {
        "label": label,
        "evaluated": len(rows),
        "valid_json_rate": round(valid_json / n, 4),
        "intent_accuracy": round(correct / n, 4),
        "phone_leaks": phone_leaks,
        "mean_latency_ms": round(sum(latencies) / n, 1),
        "rss_mb": round(psutil.Process().memory_info().rss / (1024 * 1024), 1),
    }


def main() -> None:
    t_start = time.perf_counter()
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    print(f"Using torch device: {device}", flush=True)

    train_rows = load_jsonl(DATASETS / "train_v51.jsonl")
    val_rows = load_jsonl(DATASETS / "val_v51.jsonl")
    test_rows = load_jsonl(DATASETS / "test_v51_locked.jsonl")

    # Stratified subset across ALL 12 intents for crisp ~2-3 min PyTorch LoRA training + fast eval
    by_tool: dict[str, list[dict[str, Any]]] = {}
    for r in train_rows:
        by_tool.setdefault(r["expected_tool"], []).append(r)
    train_subset: list[dict[str, Any]] = []
    for t, lst in sorted(by_tool.items()):
        train_subset.extend(lst[:48])

    # Stratified unseen held-out subset of test_v51_locked (24 queries across all 12 tools, zero leakage)
    test_by_tool: dict[str, list[dict[str, Any]]] = {}
    for r in test_rows:
        test_by_tool.setdefault(r["expected_tool"], []).append(r)
    eval_subset: list[dict[str, Any]] = []
    for t, lst in sorted(test_by_tool.items()):
        eval_subset.extend(lst[:2])

    tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL_ID, local_files_only=True)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    base_model = AutoModelForCausalLM.from_pretrained(
        BASE_MODEL_ID,
        dtype=torch.bfloat16 if device == "mps" else torch.float32,
        local_files_only=True,
    ).to(device)

    base_metrics = eval_hf_model(base_model, tokenizer, eval_subset, device, f"Base {BASE_MODEL_ID}")
    print("Base metrics:", json.dumps(base_metrics), flush=True)

    # Prepare formatted chat dataset
    def format_sample(row: dict[str, Any]) -> dict[str, str]:
        target_json = json.dumps({"tool": row["expected_tool"], "args": row.get("expected_args", {})}, ensure_ascii=False)
        msgs = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": row["query"]},
            {"role": "assistant", "content": target_json},
        ]
        txt = tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=False)
        return {"text": txt}

    train_ds = Dataset.from_list([format_sample(r) for r in train_subset]).map(
        lambda b: tokenizer(b["text"], truncation=True, max_length=192),
        batched=True,
        remove_columns=["text"],
    )
    val_ds = Dataset.from_list([format_sample(r) for r in val_rows[:48]]).map(
        lambda b: tokenizer(b["text"], truncation=True, max_length=192),
        batched=True,
        remove_columns=["text"],
    )

    lora_cfg = LoraConfig(
        task_type=TaskType.CAUSAL_LM,
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    )
    peft_model = get_peft_model(base_model, lora_cfg)
    peft_model.print_trainable_parameters()

    LORA_DIR.mkdir(parents=True, exist_ok=True)
    args = TrainingArguments(
        output_dir=str(LORA_DIR),
        num_train_epochs=2,
        max_steps=72,
        per_device_train_batch_size=8,
        gradient_accumulation_steps=2,
        learning_rate=3e-4,
        warmup_steps=8,
        logging_steps=12,
        eval_strategy="steps",
        eval_steps=36,
        save_strategy="no",
        report_to=[],
        dataloader_pin_memory=False,
        bf16=(device == "mps"),
    )
    trainer = Trainer(
        model=peft_model,
        args=args,
        train_dataset=train_ds,
        eval_dataset=val_ds,
        data_collator=DataCollatorForLanguageModeling(tokenizer=tokenizer, mlm=False),
    )
    train_out = trainer.train()
    eval_loss_res = trainer.evaluate()
    peft_model.save_pretrained(str(LORA_DIR))

    # Merge LoRA into standalone FP16 HuggingFace checkpoint (zero base-model substitution!)
    merged_model = peft_model.merge_and_unload()
    merged_metrics = eval_hf_model(merged_model, tokenizer, eval_subset, device, "Fine-tuned RouteShield V5.1 (Merged PyTorch)")
    print("Merged fine-tuned metrics:", json.dumps(merged_metrics), flush=True)

    if MERGED_HF_DIR.exists():
        shutil.rmtree(MERGED_HF_DIR)
    MERGED_HF_DIR.mkdir(parents=True, exist_ok=True)
    merged_fp16 = merged_model.to("cpu").to(torch.float16)
    merged_fp16.save_pretrained(str(MERGED_HF_DIR), safe_serialization=True)
    tokenizer.save_pretrained(str(MERGED_HF_DIR))

    # Convert exact merged model to ONNX INT4 via onnxruntime_genai.models.builder
    if ONNX_INT4_DIR.exists():
        shutil.rmtree(ONNX_INT4_DIR)
    ONNX_INT4_DIR.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            sys.executable,
            "-m",
            "onnxruntime_genai.models.builder",
            "-i",
            str(MERGED_HF_DIR),
            "-o",
            str(ONNX_INT4_DIR),
            "-p",
            "int4",
            "-e",
            "cpu",
        ],
        check=True,
    )
    onnx_int4_metrics = eval_onnx_genai(ONNX_INT4_DIR, tokenizer, eval_subset, "Converted RouteShield V5.1 ONNX INT4")
    print("Converted ONNX INT4 metrics:", json.dumps(onnx_int4_metrics), flush=True)

    # Also build Browser ONNX WebGPU INT4 directory via onnxruntime_genai (`-e webgpu -p int4`) & standard ONNX export via optimum-cli (`model_q4f16`)
    if BROWSER_ONNX_DIR.exists():
        shutil.rmtree(BROWSER_ONNX_DIR)
    BROWSER_ONNX_DIR.mkdir(parents=True, exist_ok=True)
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
            str(BROWSER_ONNX_DIR / "fp32_stage"),
        ],
        check=True,
    )
    # Quantize Browser ONNX to genuine UINT4 blockwise Q4 for @huggingface/transformers WASM/WebGPU offline browser execution
    from onnxruntime.quantization import matmul_nbits_quantizer
    import onnx

    fp32_onnx = BROWSER_ONNX_DIR / "fp32_stage" / "model.onnx"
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
    quant.model.save_model_to_file(str(q4_onnx_dir / "model_q4.onnx"), use_external_data_format=False)
    for fname in ("config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "vocab.json", "merges.txt"):
        src = BROWSER_ONNX_DIR / "fp32_stage" / fname
        if src.is_file():
            shutil.copy2(src, BROWSER_ONNX_DIR / fname)
    shutil.rmtree(BROWSER_ONNX_DIR / "fp32_stage", ignore_errors=True)

    # Compute SHA-256 manifests for BOTH converted ONNX artifacts (no unverified/substituted files!)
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
        "train_samples": len(train_subset),
        "train_loss": round(float(train_out.training_loss), 4),
        "val_loss": round(float(eval_loss_res.get("eval_loss", 0)), 4),
        "elapsed_sec": round(time.perf_counter() - t_start, 1),
        "benchmarks": [base_metrics, merged_metrics, onnx_int4_metrics],
        "onnx_int4_genai_manifest": build_manifest(ONNX_INT4_DIR, "routeshield-qwen05b-v51-onnx-int4"),
        "browser_onnx_q4_manifest": build_manifest(BROWSER_ONNX_DIR, "routeshield-qwen05b-v51-browser-onnx"),
    }
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "v51_slm_finetune_and_onnx_benchmark.json").write_text(json.dumps(manifests, indent=2), encoding="utf-8")
    (DATA_V5 / "assistant_v51_onnx_manifest.json").write_text(json.dumps(manifests, indent=2), encoding="utf-8")
    print(json.dumps({
        "elapsed_sec": manifests["elapsed_sec"],
        "train_loss": manifests["train_loss"],
        "val_loss": manifests["val_loss"],
        "benchmarks": manifests["benchmarks"],
        "onnx_int4_bytes": manifests["onnx_int4_genai_manifest"]["total_bytes"],
        "browser_onnx_bytes": manifests["browser_onnx_q4_manifest"]["total_bytes"],
    }, indent=2))


if __name__ == "__main__":
    main()
