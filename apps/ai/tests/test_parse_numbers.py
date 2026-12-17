"""Türkçe sayı ayrıştırıcısı (42 §5 E2–E3): model değeri kanıttan yeniden okunur."""

from __future__ import annotations

from datetime import date

import pytest

from travel_ai.parse.numbers import date_supported, hour_supported, parse_amount, parse_count, parse_minutes


@pytest.mark.parametrize(
    ("text", "value"),
    [
        ("3000", 3000), ("3.000 TL", 3000), ("3 bin", 3000), ("3k", 3000), ("üç bin", 3000),
        ("2-3 bin", 3000), ("1,5 bin", 1500), ("toplam 18.000", 18000), ("üç bin beş yüz", 3500),
        ("Bin lira", 1000), ("kişi başı 2.500 TL", 2500),
    ],
)
def test_amounts(text: str, value: int) -> None:
    assert parse_amount(text) == value


@pytest.mark.parametrize("text", ["bütçe yok", "3 ile 5 bin arası 2 kişi", "0 TL", "1,25"])
def test_amount_ambiguous_or_missing(text: str) -> None:
    assert parse_amount(text) is None


@pytest.mark.parametrize(
    ("text", "minutes"),
    [
        ("2 saat", 120), ("2 sa", 120), ("bir buçuk saat", 90), ("1,5 saat", 90), ("1 buçuk saat", 90),
        ("1 saat 40 dk", 100), ("90 dakika", 90), ("yarım saat", 30), ("iki saatlik", 120),
    ],
)
def test_durations(text: str, minutes: int) -> None:
    assert parse_minutes(text) == minutes


@pytest.mark.parametrize("text", ["yarım gün", "1 gün", "100 km", "2", "çok uzak olmasın"])
def test_unsupported_durations(text: str) -> None:
    # "yarım gün" desteklenmez (E3); mesafe süreye çevrilmez; birimsiz sayı süre değildir.
    assert parse_minutes(text) is None


@pytest.mark.parametrize(("text", "n"), [("6 kişi", 6), ("altı kişiyiz", 6), ("on iki kişi", 12), ("2 çocuk", 2), ("iki gece", 2)])
def test_counts(text: str, n: int) -> None:
    assert parse_count(text) == n


def test_counts_reject_ranges_and_conflicts() -> None:
    assert parse_count("köpek") is None
    assert parse_count("4-5 kişi") is None
    assert parse_count("4 yetişkin 2 çocuk") is None


def test_dates_and_hours() -> None:
    assert date_supported("14-15 Haziran", date(2027, 6, 15))
    assert date_supported("14.06", date(2027, 6, 14))
    assert date_supported("cumartesi", date(2026, 12, 19))
    assert not date_supported("pazartesi", date(2026, 12, 20))  # Pazar ≠ Pazartesi
    assert date_supported("pazar", date(2026, 12, 20))
    assert not date_supported("14 Haziran", date(2027, 7, 14))
    assert hour_supported("saat 10'da", 10) and not hour_supported("saat 10'da", 11)
