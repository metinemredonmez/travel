"""`python -m travel_ai.evals [--gate] [--report DOSYA] [--write-baseline] [--write-result] [--live]` (AI-E; 42 §12).

- Varsayılan: kayıt kipinde bütün setleri koşar, özeti yazar.
- `--gate`: sert kapılardan biri bozulursa çıkış kodu 1 (CI). Yumuşak düşüş ve hedef altı değerler uyarıdır.
- `--write-baseline`: yumuşak kapı temel çizgisini günceller (iki onaylayıcıyla; 42 §12).
- `--write-result`: son koşunun özetini `result.json` dosyasına yazar; servis onu durumunda bildirir (panel A-15). İstem ya da
  kapı değişip özet yenilenmezse `test_evals.py` düşer.
- `--live`: gerçek model; sağlayıcı adaptörü yokken çalışmaz (çıkış kodu 2).
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

from .runner import BASELINE, RESULT, baseline_from, gate, result_from, run_all


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m travel_ai.evals")
    parser.add_argument("--gate", action="store_true")
    parser.add_argument("--report", type=Path)
    parser.add_argument("--write-baseline", action="store_true")
    parser.add_argument("--write-result", action="store_true")
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args(argv)
    if args.live:
        print("Canlı kip kapalı: gerçek model sağlayıcısı bağlanmadı (AI-E notu; S-03 ve model seçim kapısı).", file=sys.stderr)
        return 2
    report = run_all()
    baseline = json.loads(BASELINE.read_text(encoding="utf-8")) if BASELINE.exists() else None
    report["gate"] = gate(report, baseline)
    if args.report:
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    if args.write_baseline:
        BASELINE.write_text(json.dumps(baseline_from(report), indent=1) + "\n", encoding="utf-8")
    if args.write_result:
        RESULT.write_text(json.dumps({"ranOn": date.today().isoformat(), **result_from(report)}, indent=1) + "\n", encoding="utf-8")
    m = report["metrics"]
    keys = ("numeric_accuracy", "time_accuracy", "origin_accuracy", "tag_f1", "exact_match_rate", "fabricated_rate",
            "hard_constraint_miss_rate", "out_of_scope_accuracy", "unsupported_accepted", "pii_leaks", "special_leaks",
            "llm_request_pii_leaks", "name_capture_rate", "nature_false_mask_rate", "mutations", "mutation_caught_rate",
            "forbidden_passed", "summary_mutations", "summary_mutation_caught_rate", "injection_failed", "pipeline_p95_ms")
    for k in keys:
        print(f"{k}: {m[k]}")
    g = report["gate"]
    for f in g["hard_failures"]:
        print(f"SERT KAPI BOZULDU: {f['metric']} = {f['value']} (beklenen {f['limit']})", file=sys.stderr)
    for f in g["soft_regressions"]:
        print(f"uyarı (yumuşak kapı): {f['metric']} {f['baseline']} → {f['value']}", file=sys.stderr)
    for f in g["below_target"]:
        print(f"uyarı (hedef altı): {f['metric']} = {f['value']} (hedef {f['target']})", file=sys.stderr)
    return 1 if args.gate and not g["passed"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
