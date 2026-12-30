# Automatic GPS refresh

The ride screen takes a GPS fix when it loads and then refreshes automatically every 5 minutes by default. **Auto-refresh GPS** in Admin lets the rider enter a whole number of minutes from 0 to 1440. `0` turns automatic refresh off. The interval is stored with the other ride defaults in `RallySettings`, so every device sees the same value. Changing the interval starts a new interval. The glance clock and cushion update on that same interval, and every second when automatic refresh is Off.

Every successful fix, including the initial one, is saved as a new row in `RallyRiderPosition`. `UpdatedAt` contains the time the device recorded the fix. Failed GPS requests do not add rows.

Each automatic refresh calls `refreshGps()`. This makes at most one Azure Maps request, from the current location to the next unvisited bonus. The remaining bonus-to-bonus hops come from memory or the directions cache.

## Offline positions

Every fix is first stored in the `rally.positionQueue` local storage entry and removed only after the server confirms it was saved. The queue survives reloads. When the browser reconnects, the queue is sent oldest first in batches of up to 50 fixes. It is also sent when the page loads, when the page becomes visible, on each automatic refresh, and every 30 seconds while fixes are pending.

The server identifies a retried fix by its capture time and coordinates rounded to six decimal places, and skips fixes already stored. This uses the existing database schema and requires no migration.

The queue holds at most 2,000 fixes. If it reaches that limit or browser storage fills up, the oldest fixes are removed. At the default interval, 2,000 fixes cover almost seven days.

While offline, the screen keeps the previously displayed drive times. On reconnection, if an earlier refresh missed its drive times, the app refreshes GPS once.

## Background tabs

Automatic refresh continues to try while the tab is in the background, but browsers can delay or suspend background timers. When the rider returns to the page and an interval has elapsed, the app performs one refresh. A closed page does not record positions.
