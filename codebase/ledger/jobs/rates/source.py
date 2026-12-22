"""Where missing rates come from: Yahoo Finance, the source the sheet's daily fetch uses (api/rates-schema.gs).

    GC=F     gold, US dollars per troy ounce
    <CCY>=X  units of CCY per US dollar

A rate is the units of a currency that buy one gram of gold on a day: the day's gold close per ounce
÷ 31.1034768 × the currency's close per dollar, to 8 places. A day's set is whole or it is nothing: a
day the source lacks gold or any one currency for (a weekend, a holiday) has no set.

This is the only file in the job that reaches the internet. It sends nothing but the symbol and the
dates asked for.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo

from py_logging import get_logger

logger = get_logger(__name__)

SOURCE_URL = "https://query1.finance.yahoo.com/v8/finance/chart/"
GOLD_SYMBOL = "GC=F"
QUOTE_CURRENCY = "USD"
GRAMS_PER_TROY_OUNCE = Decimal("31.1034768")
RATE_PLACES = Decimal("0.00000001")
_TIMEOUT_SECONDS = 30
# The source answers a request with no client name with an error.
_HEADERS = {"User-Agent": "Mozilla/5.0 (ledger-jobs)", "Accept": "application/json"}


class RatesSourceError(RuntimeError):
    """The source could not be read. The message is safe to show."""


def parse_chart(body: Any) -> dict[date, Decimal]:
    """A chart answer as {day: close}. A day is the trading day in the exchange's own timezone; a day
    with no close is left out. Raises ValueError when the answer is not a chart."""
    try:
        result = body["chart"]["result"][0]
        zone = ZoneInfo(result["meta"]["exchangeTimezoneName"])
        stamps = result.get("timestamp") or []
        closes = result["indicators"]["quote"][0].get("close") or [] if stamps else []
    except (KeyError, IndexError, TypeError) as error:
        raise ValueError("not_a_chart") from error
    days: dict[date, Decimal] = {}
    for stamp, close in zip(stamps, closes):
        if close is None or isinstance(close, bool) or not isinstance(stamp, (int, Decimal)):
            continue
        price = Decimal(str(close))
        if price.is_finite() and price > 0:
            # Later bars of the same day (the live one) replace earlier ones.
            days[datetime.fromtimestamp(int(stamp), UTC).astimezone(zone).date()] = price
    return days


def derive(gold: dict[date, Decimal], per_quote: dict[str, dict[date, Decimal]], codes: list[str]) -> dict[date, dict[str, Decimal]]:
    """Whole rate sets by day: only the days that have gold and every currency asked for."""
    sets: dict[date, dict[str, Decimal]] = {}
    for day, ounce in gold.items():
        gram = ounce / GRAMS_PER_TROY_OUNCE
        rates: dict[str, Decimal] = {}
        for code in codes:
            price = Decimal(1) if code == QUOTE_CURRENCY else per_quote.get(code, {}).get(day)
            if price is None:
                break
            rate = (gram * price).quantize(RATE_PLACES, rounding=ROUND_HALF_UP)
            if rate <= 0:
                break
            rates[code] = rate
        if len(rates) == len(codes):
            sets[day] = rates
    return sets


def _fetch(symbol: str, first: date, last: date) -> dict[date, Decimal]:
    query = urllib.parse.urlencode(
        {
            "period1": int(datetime.combine(first - timedelta(days=1), time.min, UTC).timestamp()),
            "period2": int(datetime.combine(last + timedelta(days=2), time.min, UTC).timestamp()),
            "interval": "1d",
        }
    )
    request = urllib.request.Request(f"{SOURCE_URL}{urllib.parse.quote(symbol, safe='')}?{query}", headers=_HEADERS, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=_TIMEOUT_SECONDS) as response:
            days = parse_chart(json.loads(response.read().decode("utf-8"), parse_float=Decimal))
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        logger.warning(f"_fetch: symbol={symbol} reason={type(error).__name__}")
        raise RatesSourceError("The rates source (Yahoo Finance) could not be read. Nothing was written; sync again later.") from error
    logger.info(f"_fetch: symbol={symbol} days={len(days)}")
    return days


def fetch_rates(first: date, last: date, codes: list[str]) -> dict[date, dict[str, Decimal]]:
    """Whole rate sets for the days from `first` to `last` that the source has every price for."""
    gold = _fetch(GOLD_SYMBOL, first, last)
    per_quote = {code: _fetch(f"{code}=X", first, last) for code in codes if code != QUOTE_CURRENCY}
    return {day: rates for day, rates in derive(gold, per_quote, codes).items() if first <= day <= last}
