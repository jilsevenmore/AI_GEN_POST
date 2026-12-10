from app.services.panchang import compute_all_calendar_events, compute_indian_events, get_international_holidays
from datetime import date

print("=== International Holidays (Dec 2026 - Jan 2027) ===")
holidays = get_international_holidays(date(2026, 12, 1), date(2027, 1, 31))
for h in holidays:
    print("  %s | %s | %s" % (h["start_date"], h["title"], h["source"]))

print()
print("=== All Events (Dec 2026 - Mar 2027) ===")
all_events = compute_all_calendar_events(date(2026, 12, 1), months=4)
for e in all_events:
    print("  %s | %s | %s | tithi=%s" % (e["start_date"], e["title"], e["source"], e["tithi"]))
print("Total: %d events" % len(all_events))
