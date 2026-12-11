/**
 * Strip Google Calendar holiday boilerplate from an event description.
 *
 * Google-exported holiday events carry descriptions like:
 *   "Observance"
 *   "To hide observances, go to Google Calendar Settings > Holidays in India."
 * Those lines are noise for post generation / keyword extraction, so they are
 * removed (including when embedded mid-text). Standalone generic labels
 * ("Observance", "Public holiday") are dropped as whole lines. Returns ''
 * when nothing meaningful remains, so callers can omit the Context line.
 */
export function sanitizeCalendarDescription(description?: string | null): string {
  if (!description?.trim()) return ''

  const withoutBoilerplate = description
    // Boilerplate sentences anywhere in the text, up to the period/newline
    .replace(/to hide (observances|holidays)\b[^\n.]*/gi, ' ')
    .split('\n')
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter(
      (line) =>
        line !== '' &&
        !/^to hide (observances|holidays)\b/i.test(line) &&
        !/^(observance|public holiday)\.?$/i.test(line)
    )
    .join('\n')
    .trim()

  return withoutBoilerplate
}
