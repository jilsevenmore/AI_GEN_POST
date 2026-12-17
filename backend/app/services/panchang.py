"""Gujarati & Hindi Panchang + International holidays computation.

Uses TWO real Python libraries only (no hardcoded events):
- `holidays` library for international holidays (Christmas, New Year, Republic Day, etc.)
- `pymeeus` library for Hindu lunisolar calculation (tithi, paksha from sun/moon positions)

No hardcoded festival dates or events. All data comes from live library computation.
"""

import logging
from datetime import date, datetime, timedelta, timezone
from typing import List, Dict, Any, Optional

try:
    import holidays
    HOLIDAYS_AVAILABLE = True
except Exception:
    HOLIDAYS_AVAILABLE = False

try:
    import pymeeus.Sun
    import pymeeus.Moon
    import pymeeus.Epoch
    PYMEEUS_AVAILABLE = True
except Exception:
    PYMEEUS_AVAILABLE = False

logger = logging.getLogger(__name__)


# Tithi names (1-30, where 15 is Purnima/Amavasya depending on paksha)
TITHI_NAMES = {
    1: "Pratipada",
    2: "Dwitiya",
    3: "Tritiya",
    4: "Chaturthi",
    5: "Panchami",
    6: "Shashthi",
    7: "Saptami",
    8: "Ashtami",
    9: "Navami",
    10: "Dashami",
    11: "Ekadashi",
    12: "Dwadashi",
    13: "Trayodashi",
    14: "Chaturdashi",
    15: "Purnima",  # Shukla Paksha
    16: "Pratipada",  # Krishna Paksha starts
    17: "Dwitiya",
    18: "Tritiya",
    19: "Chaturthi",
    20: "Panchami",
    21: "Shashthi",
    22: "Saptami",
    23: "Ashtami",
    24: "Navami",
    25: "Dashami",
    26: "Dwadashi",
    27: "Trayodashi",
    28: "Chaturdashi",
    29: "Amavasya",  # Krishna Paksha
    30: "Amavasya",
}


# Hindu month names (lunar) - convertdate uses 1-12
HINDU_MONTH_NAMES = {
    1: "Chaitra",
    2: "Vaishakha",
    3: "Jyeshtha",
    4: "Ashadha",
    5: "Shravana",
    6: "Bhadrapada",
    7: "Ashvin",
    8: "Kartika",
    9: "Margashirsha",
    10: "Pausha",
    11: "Magha",
    12: "Phalguna",
}


def _get_tithi_name(tithi_num: int, paksha: Optional[str]) -> str:
    """Convert tithi number to name based on paksha."""
    if paksha == "Shukla":
        return TITHI_NAMES.get(tithi_num, f"Tithi {tithi_num}")
    elif paksha == "Krishna":
        if tithi_num >= 16:
            return TITHI_NAMES.get(tithi_num, f"Tithi {tithi_num}")
        else:
            return TITHI_NAMES.get(tithi_num + 15, f"Tithi {tithi_num}")
    return f"Tithi {tithi_num}"


def _calculate_tithi_paksha(year: int, month: int, day: int) -> tuple:
    """Calculate tithi number, name, and paksha using pymeeus (sun/moon positions)."""
    if not PYMEEUS_AVAILABLE:
        return None, None, None

    try:
        import pymeeus.Sun
        import pymeeus.Moon
        import pymeeus.Epoch

        e = pymeeus.Epoch.Epoch(year, month, day, 12)
        sun = pymeeus.Sun.Sun()
        moon = pymeeus.Moon.Moon()

        sun_result = sun.apparent_longitude_coarse(e)
        sun_lon = float(sun_result[0]) % 360

        moon_pos = moon.apparent_ecliptical_pos(e)
        moon_lon = float(moon_pos[0]) % 360

        diff = (moon_lon - sun_lon) % 360
        tithi_value = diff / 12.0
        tithi_num = int(tithi_value) + 1  # 1-30

        paksha = "Shukla" if tithi_num <= 15 else "Krishna"
        tithi_name = _get_tithi_name(tithi_num, paksha)

        return tithi_num, tithi_name, paksha
    except Exception as exc:
        logger.debug(f"Tithi calculation failed for {year}-{month}-{day}: {exc}")
        return None, None, None


# ---------------------------------------------------------------------------
# International holidays via `holidays` library
# ---------------------------------------------------------------------------
def get_international_holidays(
    start_date: date,
    end_date: date,
    countries: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    """Fetch international holidays (Christmas, New Year, etc.) using `holidays` lib."""
    countries = countries or ["US", "IN", "GB", "AU", "CA", "NZ", "ZA", "IE"]
    events: List[Dict[str, Any]] = []

    if not HOLIDAYS_AVAILABLE:
        logger.warning("holidays library not available; no international holidays")
        return events

    years = set(range(start_date.year, end_date.year + 1))

    for country in countries:
        try:
            # observed=False keeps only the official statutory date of each
            # holiday and drops the shifted repeats (e.g. "Day after New
            # Year's Day (observed)" on Mon Jan 4 when Jan 2 falls on a
            # weekend), so the calendar shows one entry per holiday.
            country_holidays = holidays.country_holidays(
                country, years=years, observed=False
            )
            for dt, name in country_holidays.items():
                if start_date <= dt <= end_date:
                    events.append(
                        {
                            "title": name,
                            "description": f"International holiday ({country})",
                            "start_date": dt,
                            "end_date": dt,
                            "is_all_day": True,
                            "tithi": None,
                            "festival_name": name,
                            "event_type": "festival",
                            "source": "international",
                            "source_event_id": f"holiday:{country}:{name}:{dt.isoformat()}",
                            "location": None,
                            "metadata_": {
                                "holiday_source": "holidays-lib",
                                "country": country,
                                "computed_at": datetime.now(timezone.utc).isoformat(),
                            },
                        }
                    )
        except Exception as exc:
            logger.warning(f"Failed to load holidays for {country}: {exc}")

    return events


def compute_indian_events(
    start_date: date,
    months: int = 12,
    sources: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    """Compute Gujarati/Hindi calendar events using REAL Hindu lunisolar calculation.

    For each day in the range, computes tithi using `pymeeus` (sun/moon positions).
    No hardcoded festival dates - all dates computed from astronomical positions.
    """
    sources = sources or ["gujarati", "hindi"]
    end_date = start_date + timedelta(days=30 * months)

    events: List[Dict[str, Any]] = []

    if not PYMEEUS_AVAILABLE:
        logger.warning("pymeeus not available; no Hindu calendar events")
        return events

    try:
        from convertdate import indian_civil
        HAS_CONVERTDATE = True
    except Exception:
        HAS_CONVERTDATE = False

    current = start_date
    while current <= end_date:
        try:
            tithi_num, tithi_name, paksha = _calculate_tithi_paksha(
                current.year, current.month, current.day
            )

            if tithi_num is not None:
                # Compute Hindu month using convertdate
                hindu_month = None
                if HAS_CONVERTDATE:
                    try:
                        hindu_year, hindu_month, hindu_day = indian_civil.from_gregorian(
                            current.year, current.month, current.day
                        )
                    except Exception:
                        pass

                for source in sources:
                    events.append(
                        {
                            "title": f"Tithi {tithi_name}",
                            "description": f"Hindu tithi: {tithi_name} ({paksha})",
                            "start_date": current,
                            "end_date": current,
                            "is_all_day": True,
                            "tithi": tithi_name,
                            "festival_name": tithi_name,
                            # Must stay within the CalendarEventType API contract
                            # (festival/birthday/meeting/reminder); "tithi" here
                            # made GET /calendar/events fail validation -> 500.
                            "event_type": "festival",
                            "source": source,
                            "source_event_id": f"panchang:{source}:tithi:{current.isoformat()}",
                            "location": None,
                            "metadata_": {
                                "panchang_source": "pymeeus",
                                "tithi_num": tithi_num,
                                "paksha": paksha,
                                "hindu_month": HINDU_MONTH_NAMES.get(hindu_month, "") if HAS_CONVERTDATE else "",
                                "computed_at": datetime.now(timezone.utc).isoformat(),
                            },
                        }
                    )

            current += timedelta(days=1)

        except Exception as exc:
            logger.debug(f"Panchang computation failed for {current}: {exc}")
            current += timedelta(days=1)

    # Deduplicate by (source, source_event_id)
    seen: set = set()
    unique_events: List[Dict[str, Any]] = []
    for ev in events:
        key = (ev["source"], ev["source_event_id"])
        if key in seen:
            continue
        seen.add(key)
        unique_events.append(ev)

    # Sort by date
    unique_events.sort(key=lambda e: e["start_date"])

    logger.info(
        "Computed Indian calendar events",
        extra={"count": len(unique_events), "sources": sources, "window_months": months},
    )
    return unique_events


def compute_all_calendar_events(
    start_date: date,
    months: int = 12,
    sources: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    """Compute ALL calendar events: Indian panchang + international holidays."""
    sources = sources or ["gujarati", "hindi"]

    indian_events = compute_indian_events(
        start_date=start_date,
        months=months,
        sources=sources,
    )

    end_date = start_date + timedelta(days=30 * months)
    international_events = get_international_holidays(
        start_date=start_date,
        end_date=end_date,
    )

    all_events = indian_events + international_events

    # Deduplicate by (start_date, title)
    seen: set = set()
    unique_events: List[Dict[str, Any]] = []
    for ev in all_events:
        key = (ev["start_date"], ev["title"])
        if key in seen:
            continue
        seen.add(key)
        unique_events.append(ev)

    # Sort by date
    unique_events.sort(key=lambda e: e["start_date"])

    logger.info(
        "Computed all calendar events",
        extra={
            "indian_count": len(indian_events),
            "international_count": len(international_events),
            "total_count": len(unique_events),
        },
    )
    return unique_events
