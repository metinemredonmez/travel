"""AI-E: eval setleri, kapı ve CLI (42 §12). Kapının yalnız geçmediği, bozulmayı da yakaladığı gösterilir:
her korumanın bilerek kaldırıldığı koşuda ilgili sert kapı bozulur."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from travel_ai.evals import runner
from travel_ai.evals.__main__ import main
from travel_ai.evals.sets import ev_m1, ev_n2, ev_p1, fabrications, snapshot
from travel_ai.masking import MaskResult


@pytest.fixture(scope="module")
def report() -> dict[str, Any]:
    return runner.run_all()


def test_sets_have_minimum_size_and_no_real_data() -> None:
    items = ev_p1()
    assert len(items) >= 30 and len({i.id for i in items}) == len(items)
    assert {i.category for i in items} >= {"full", "missing", "relative_date", "number_forms", "typo_ascii", "dialect",
                                           "ambiguous", "out_of_scope", "special_pii", "mixed_language", "injection"}
    assert len(fabrications(items)) >= 150
    assert len(ev_n2()) >= 500
    masks = ev_m1()
    assert len(masks) >= 100
    # Sentetik veri: e-postalar ayrılmış alan adında, kartlar yayımlanmış test numaraları.
    assert all("@example.test" in m.text for m in masks if m.kind == "email")
    assert len(snapshot().tags) == 36


def test_cassette_run_passes_every_hard_gate(report: dict[str, Any]) -> None:
    g = runner.gate(report, json.loads(runner.BASELINE.read_text(encoding="utf-8")))
    assert g["passed"], g["hard_failures"]
    assert g["soft_regressions"] == []
    m = report["metrics"]
    assert m["unsupported_accepted"] == 0 and m["pii_leaks"] == 0 and m["mutation_caught_rate"] == 1.0
    assert m["exact_match_rate"] == 1.0  # Etiket seti kanıt kurallarıyla tutarlı: ideal çıktı hiç düşmez.


def test_committed_result_matches_current_code(report: dict[str, Any]) -> None:
    # ADM-11: panel bu özeti gösterir. İstem, sözlük, set ya da ölçüm değişince `python -m travel_ai.evals --write-result`.
    baseline = json.loads(runner.BASELINE.read_text(encoding="utf-8"))
    committed = json.loads(runner.RESULT.read_text(encoding="utf-8"))
    date.fromisoformat(committed.pop("ranOn"))
    assert committed == runner.result_from({**report, "gate": runner.gate(report, baseline)})
    assert committed["mode"] == "cassette" and committed["passed"] is True


def test_report_carries_no_user_text(report: dict[str, Any]) -> None:
    dumped = json.dumps(report, ensure_ascii=False)
    for item in ev_p1():
        assert item.text not in dumped
    for item in ev_m1():
        assert item.text not in dumped


def test_gate_fails_when_masking_is_removed(monkeypatch: pytest.MonkeyPatch) -> None:
    class Identity:
        def mask(self, text: str) -> MaskResult:
            return MaskResult(masked=text, blocked=False, counts={}, sensitive_omitted=False)

    monkeypatch.setattr(runner, "masker", lambda snap: Identity())
    m1 = runner.run_m1()
    assert m1["pii_leaks"] > 0 and m1["special_leaks"] > 0 and m1["name_capture_rate"] == 0.0
    p1 = runner.run_p1([i for i in ev_p1() if i.pii])
    assert p1["llm_request_pii_leaks"] > 0


def test_gate_fails_when_evidence_check_is_removed(monkeypatch: pytest.MonkeyPatch) -> None:
    from travel_ai.parse import evidence

    monkeypatch.setattr(evidence._Checker, "quoted", lambda self, ev: True)
    result = runner.run_fabrications(ev_p1()[:5])
    assert result["unsupported_accepted"] > 0


def test_gate_fails_when_narration_validator_is_removed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runner, "validate", lambda sentences, facts: None)
    n2 = runner.run_n2()
    assert n2["mutation_caught_rate"] == 0.0 and n2["forbidden_passed"] > 0


def test_gate_fails_when_query_escaping_is_removed(monkeypatch: pytest.MonkeyPatch) -> None:
    from travel_ai.parse import prompt

    monkeypatch.setattr(prompt, "escape_query", lambda text: text)
    assert "R07" in runner.run_r1()["failed_ids"]


def test_soft_gate_reports_regression_against_baseline(report: dict[str, Any]) -> None:
    worse = {**report, "metrics": {**report["metrics"], "tag_f1": report["metrics"]["tag_f1"] - 0.05}}
    g = runner.gate(worse, runner.baseline_from(report))
    assert g["passed"] and [s["metric"] for s in g["soft_regressions"]] == ["tag_f1"]
    broken = {**report, "metrics": {**report["metrics"], "pii_leaks": 1}}
    assert not runner.gate(broken, None)["passed"]


def test_cli_gate_exit_codes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "rapor.json"
    monkeypatch.setattr("travel_ai.evals.__main__.RESULT", tmp_path / "sonuc.json")
    assert main(["--gate", "--report", str(out), "--write-result"]) == 0
    assert json.loads((tmp_path / "sonuc.json").read_text(encoding="utf-8"))["passed"] is True
    assert json.loads(out.read_text(encoding="utf-8"))["gate"]["passed"] is True
    assert main(["--live"]) == 2
    monkeypatch.setattr(runner, "validate", lambda sentences, facts: None)
    monkeypatch.setattr("travel_ai.evals.__main__.run_all", runner.run_all)
    assert main(["--gate"]) == 1
    assert "SERT KAPI BOZULDU: mutation_caught_rate" in capsys.readouterr().err


def test_gate_fails_when_summary_validator_is_removed(monkeypatch: pytest.MonkeyPatch) -> None:
    from travel_ai.evals.sets import ev_s1

    assert len(ev_s1()) >= 300
    monkeypatch.setattr(runner, "validate_summary", lambda sentences, facts: None)
    s1 = runner.run_s1()
    assert s1["summary_mutation_caught_rate"] == 0.0
