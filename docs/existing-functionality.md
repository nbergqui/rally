# Existing functionality

This describes what the app does today. It is a functional record of the current Angular and Express code, for a rewrite. It is not a target design.

The app is a single-user tracker for one motorcycle rally (the page title is IBR). The rider plans a sequence of bonus stops on a multi-day leg, and watches whether the estimated time still left to ride fits inside the time still left before that leg’s checkpoint. Missing the checkpoint is a disqualification. The number that matters is the cushion: time remaining until the checkpoint, minus estimated travel time still to go.

There is no login, no rally setup screen, and no way in the UI to add bonuses or edit leg times. Bonuses, coordinates, points, and leg windows are loaded in SQL and then managed from the phone.

## What a session looks like

On load the app:

1. Reads every bonus and every leg from the database.
2. Asks the browser for the device’s GPS position once (high accuracy, 10 second timeout). It does not keep watching the position.
3. Selects leg 3. The leg picker exists in the template but is wrapped in `@if (false)`, so the rider cannot change legs. `activeLegId` is hardcoded to `3`, and the header reads `legs[2]` (the array is ordered by leg number, and the code assumes leg numbers are 1, 2, 3, …).
4. Asks the server for driving legs between the included bonuses on that leg, in ordinal order.
5. If GPS succeeded, asks the server for driving legs from the current position through the unvisited included bonuses.

A failed location request is stored on the client and never shown. With no position, the remaining-route list stays empty, so the headline “remaining” drive time and distance fall to zero and only layover minutes are left. The cushion then looks much better than the ride actually is.

Nothing refreshes on its own. Moving, traffic changes, and the clock require a reload. The cushion does use the current clock at render time, but the drive times stay at whatever Azure Maps returned on the last load.

## The screen

One scrolling page, built for a phone (larger headings under 600px). Three lines at the top, then the planned stops, then the unplanned stops, then a local checklist.

**Clock line.** `{leg number} | {time left in the leg} | {cushion}`

The cushion is green when it is zero or positive and red when it is negative. Example shape: `3 | 14h 5m | +02h 10m`.

**Remaining line**, prefixed `R`. Distance still to ride, in whole miles, then remaining travel time, then points still unclaimed on included stops that are not yet marked visited. Example: `R | 840m | 16h 22m | 3200p`.

**Total line**, prefixed `T`. Same three figures for the whole included plan, including stops already marked visited. Example: `T | 2100m | 38h 4m | 4500p`.

Included stops are an accordion that can have several panels open. Each header is `{code} | {name} | {points}p | {layover minutes}`. The header is green when the stop is marked visited. The layover number is red when it is anything other than 0 or 10.

Available (not included) stops are a second accordion, one panel open at a time, sorted by bonus code. Each header is `{code} | {name} | {points}p`.

## The cushion

This is the metric the page is built around.

**Time left in the leg.** Compare now with the leg’s start.

- If the start is still in the future, the reference instant is the start, and “time left” is the full window from start to checkpoint. ETAs are projected from the start rather than from now.
- If the start has passed, the reference instant is now, and “time left” is checkpoint minus now.
- If the checkpoint has passed, the display is `0h 0m`.

Hours and minutes here are not zero-padded (`14h 5m`).

**Remaining travel time.** Sum of:

- Azure Maps drive time from the current GPS fix to the first unvisited included bonus, then from each unvisited included bonus to the next, in ordinal order.
- Layover minutes on every unvisited included bonus on the leg, including the last one.

Rounded to the nearest minute and shown as `{h}h {m}m`.

**Cushion.** Time left in the leg, minus that remaining travel time.

- Zero or positive: ahead, shown `+HHh MMm` in green (hours and minutes zero-padded).
- Negative: the ride no longer fits, shown `-HHh MMm` in red.

A negative cushion is the disqualification warning. The app does not compute a separate “you are already late” state beyond clamping time-left to zero, and it does not alert.

**What the cushion includes that an arrival time does not.** The per-stop ETA further down the page does not include the layover at the stop you are arriving at. The headline remaining time does include a layover at every remaining stop, last stop included. If the checkpoint itself is stored as a bonus with a layover, that layover is subtracted from the cushion even though the rider only has to arrive by the checkpoint.

**Total line, for comparison.** Drive time is the chain of every included bonus in ordinal order, visited or not. It does not start from GPS. Time adds layover on every included bonus, visited or not. Points are the sum of included bonuses. Distance is the sum of those planned driving legs, in whole miles. Totals need at least two included bonuses; otherwise distance and drive time are zero.

## Planning a leg

A bonus belongs to one leg. On that leg it is either in the plan (`Include`) or in the available list. Order is `Ordinal`, ascending. The rider changes the plan from the stop panels. Every change is saved immediately and the routes are recalculated.

**Include.** Slide the toggle on an available stop to put it in the plan, or on an included stop to take it out. It keeps the ordinal it already has. There is no “add to the end.” Start and end of a leg are themselves bonuses (scratch data uses codes like `CVST1` / `CVEN1`, 0 points, ordinals 1 and 999), so a newly included bonus only sits in the middle if its ordinal was already between the neighbors.

**Order.** Up and down buttons swap ordinals with the included neighbor on this leg. The top stop cannot move up. The bottom stop cannot move down. Nothing forces the start bonus to stay first or the checkpoint bonus to stay last. Swaps exchange the two numbers; they do not renumber the list.

**Layover.** A number field on each included stop, minutes, saved on every change. Negative values are stored as 0. The field does not say what the minutes are for. The only UI hint is the red color when the value is not 0 or 10, which is the rider’s own convention for “still needs attention,” not a rule in the data.

**Visited.** Stops are never marked visited out of order. A **Visit** button appears only on the next unvisited Included item (first unvisited in included order, including gas/meal/rest). A **Return** button appears only on the last visited item (to un-visit). Earlier visited rows keep a green header with no control; later unvisited rows have neither button. Visited stops stay in the included list and still count toward the total line. They drop out of remaining points, and the remaining route skips them: the next driving leg runs from GPS to the first stop that is still included and not visited, then between the other unvisited included stops. Marking visited does not redraw the full planned chain, only the remaining chain. Excluding a visited stop hides it in the available list; the visited flag stays set, and including it again brings it back already visited.

**Points, hours, description.** Points are a number on the bonus, summed as above. There is no combo scoring, penalty, or bonus-category logic. `AvailableHours` and `Description` are shown on bonus cards (`{description} | Hours: {hours}`). When the hours string parses as a clock window, the card shows **Looks closed** if the stop’s ETA (or the current clock when there is no ETA) falls outside that window in the stop’s time zone. Unparsed hours, including daylight-only text, show no warning. The warning does not block Visit, Add, or routing.

**Navigation.** Each included and available stop has two links, both from its stored coordinates: Google Maps search, and Waze with navigation started. Visited stops with no coordinates show no route math. The links are omitted from the route calculation when coordinates are missing or not numbers; those hops are skipped.

## Per-stop route detail

On an included stop that is not yet visited, has coordinates, and has a matching driving leg, the panel shows:

- **ETA.** Reference instant (leg start, or now) plus the running travel minutes, in local time.
- **From previous.** This hop’s drive time and whole miles.
- **Running total.** Drive time and miles from the start of the remaining chain through this stop, plus layover on earlier unvisited stops, and not this stop’s own layover.

Unvisited “from previous” and running totals follow the remaining chain: GPS→first unvisited bonus when a position is loaded, then hops between consecutive unvisited bonuses (`remainingHops` when present, otherwise planned `hops` between those same bonuses). After a visit, hops that leave a visited stop are not used.

If GPS is missing, the first unvisited bonus uses a planned inbound hop only when that hop does not leave a visited included stop (e.g. a start pad); otherwise detail is blank. Later unvisited bonuses use planned hops between consecutive unvisited bonuses only.

## Checklist

Below the lists, a checklist the rider uses at a stop. It is entirely in the browser. Toggles are not saved, not tied to a bonus, and reset on reload. **Clear Checklist** turns them all off.

- **Bonus.** Check rally book. Picture: angle, distance. Submit bonus (audio, lat, lon). Pack flag.
- **Meal.** Start clock. Picture: flag, food, menu. End clock. Submit bonus (time, lat, lon). Pack flag.
- **Rest.** Start clock. Aux power off. Bubbler off. Then bubbler on, aux power on, picture (rider’s choice), end clock, submit bonus (time, lat, lon).
- **Gas.** Reset odometer.
- **All.** Trash, snack, Yeti, gear change, helmet charger.

“Submit” here is a reminder. The app does not submit anything to the rally organizer.

## Data

SQL Server, database and credentials from the environment. Three tables. `CREATE TABLE` for the bonus and leg tables is not in the repo; the columns below are what the queries read and write. `BonusCode` is the key the API uses, not `BonusID`.

**`dbo.RallyBonuses`**

| Column | Role |
| --- | --- |
| BonusID | Integer id. Not used by the UI. |
| BonusCode | Short code. Identity for updates and route labels. |
| BonusName | Display name. |
| Points | Integer points. |
| Latitude, Longitude | Decimal degrees. Used for maps links and routing. |
| AvailableHours | Free text. Shown on the card; parsed clock windows can raise a Looks closed warning. |
| Description | Free text. Display only. |
| Leg | Leg number this bonus belongs to. |
| Ordinal | Order within the leg. |
| Include | In the plan or in the available list. |
| Visited | Claimed or not. |
| LayoverMinutes | Added into travel-time totals as described above. |

**`dbo.RallyLeg`**

| Column | Role |
| --- | --- |
| LegId | Integer id. Not used by the UI. |
| Leg | Leg number. The UI assumes these are 1-based and contiguous. |
| StartTime | When the leg window opens. |
| CheckpointTime | When the leg must be finished. Compared with remaining travel time. |

Scratch SQL shows three legs with multi-day windows (start and checkpoint several days apart) and a start bonus plus an end bonus on each leg, both placed at the same coordinates.

**`dbo.RallyDirectionsCache`**

Primary key of start latitude, start longitude, end latitude, end longitude. Stores the Azure Maps JSON and a `CreatedAt` timestamp. Entries are never expired or invalidated. The stored JSON has each route’s `legs` and `sections` removed; the summary (travel time and length) is what later calculations read.

## How a route is estimated

The server calls the Azure Maps Route Directions API (`api-version` 1.0).

- Travel mode is `car`. It is not a motorcycle profile.
- `traffic` is true, and the time used is `summary.travelTimeInSeconds`, so the estimate includes traffic as of the request.
- `computeTravelTimeFor` is `all`, but only `travelTimeInSeconds` is kept. Historic, no-traffic, and incident times are discarded.
- Length comes from `summary.lengthInMeters`, converted to miles by dividing by 1609.34, then rounded to two decimals for the API and to a whole mile on screen.
- Calls are one hop at a time, in order. A hop with bad coordinates or a failed response is skipped. The chain continues without that segment, so a failure shortens the remaining time.

Before calling Azure, the server looks up the cache. On a miss it stores the trimmed response. Start coordinates are rounded to six decimal places before the lookup and the insert. End coordinates are not rounded. The comment in the code says four decimal places; the arithmetic uses six. A cache row lives until someone deletes it.

Two calculations:

- **Planned chain** (`POST /api/routes` with `{ leg }`). Included bonuses on that leg, ordinal order. No route if fewer than two. Does not consider visited or GPS.
- **Remaining chain** (`POST /api/routes/remaining` with `{ leg, latitude, longitude }`). Unvisited included bonuses. First hop is `CURRENT_LOCATION` to the first of those. Further hops are only between unvisited included bonuses.

## API the UI actually calls

All under `/api`. The client uses a relative `/api` base, so the browser and the API are the same host in production.

| Call | Effect |
| --- | --- |
| `GET /bonuses` | Every bonus, ordered by leg then ordinal. |
| `GET /legs` | Every leg, ordered by leg number. |
| `PATCH /bonuses/:bonusCode` | Set `Include` and/or `Visited`. |
| `PATCH /bonuses/:bonusCode/layover` | Set `LayoverMinutes` (required, number, ≥ 0). |
| `PATCH /bonuses/ordinal` | Body is `[{ BonusCode, Ordinal }, …]`. Updates those ordinals, then returns the touched bonuses. |
| `POST /routes` | Planned driving legs for a leg number. |
| `POST /routes/remaining` | Remaining driving legs from a lat/lon. |

`GET /hello` is called on load and the result is never rendered. `POST /data` echoes a name and has no caller. `GET /health` returns plain text and is unused by the UI.

There is no auth on any route.

## Runtime and deploy

- **UI.** Angular 19, one standalone component, Angular Material (azure-blue), flex-layout. No router. The only page is this screen.
- **Server.** Express on `PORT` or 3000. Serves `/api`, then the built files from `../browser`, then falls back to `index.html`. CORS allows `http://localhost:4200` only.
- **Database.** `mssql` against Azure SQL (`encrypt: true`). Connection settings: `DB_USER`, `DB_PASSWORD`, `DB_SERVER`, `DB_NAME`, port 1433. The pool connects at startup. The process still listens if that connection fails.
- **Maps.** `AZURE_MAPS_KEY`. The maps client is constructed when the server loads, and it throws if the key is missing.
- **Deploy.** Push to `main` runs GitHub Actions: Node 22, production Angular build, copy `server/` plus the root `package.json` into `dist`, zip, deploy to the Azure Web App `ibr-rally`. The production `npm install` step in that workflow is commented out.

Local `ng serve` has no proxy. A commented line in the API client points at `http://localhost:3000/api` instead of `/api`.

## Behaviors that are easy to misread

These are what the code does. A rewrite should treat them as current behavior, not as requirements, unless we decide to keep them.

- The rider cannot switch legs. The app always opens on leg 3.
- Location is sampled once per page load. There is no tracking and no refresh.
- If GPS fails, remaining drive time and distance are zero and the cushion ignores the ride.
- Remaining time charges a layover at every unvisited stop, including the checkpoint bonus. The ETA on a stop does not charge that stop’s layover.
- After a stop is marked visited, later “from previous” and running totals follow the remaining GPS→unvisited chain (or unvisited→unvisited planned hops when GPS is missing), not hops out of the visited stop.
- A skipped or failed maps hop is dropped. Totals get smaller, and the cushion gets more optimistic.
- Drive time is a car route with live traffic, cached forever, keyed only by the coordinates.
- Leg start and checkpoint cannot be edited in the app. Neither can bonus identity, points, coordinates, hours, description, or which leg a bonus is on.
- The checklist does not persist and does not submit evidence.
- The header looks up the leg as `legs[activeLegId - 1]`. That is correct only while leg numbers are 1, 2, 3, … in order.
