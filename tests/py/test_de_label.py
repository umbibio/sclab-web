"""DE results are labelled with the name the user gave the run (user report 2026-12-22: every result had the same name)."""
import pytest

from sclab_web.rpc import _de_label

P = {"group_key": "leiden", "method": "wilcoxon"}


@pytest.mark.parametrize("key, step, want", [
    ("differential_expression", {}, "DE · leiden · wilcoxon"),
    ("differential_expression_2", {}, "DE · leiden · wilcoxon · 2"),
    ("differential_expression_wt_vs_ko", {"name": "wt_vs_ko"}, "wt_vs_ko"),
    ("differential_expression_wt_vs_ko_2", {"name": "wt_vs_ko"}, "wt_vs_ko · 2"),
    ("differential_expression_late", {}, "late"),          # no history: read from the key
    ("differential_expression_late_3", {}, "late · 3"),
])
def test_de_label(key, step, want):
    assert _de_label(key, P, step) == want
