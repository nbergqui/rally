# Feature plan

Product behavior for the rewrite. Technology choices are in `docs/tech-stack-plan.md`. What the current app does is in `docs/existing-functionality.md`.

This pass reproduces the current calculations. The screen changes below are how the app is used on the motorcycle. Other behavior changes are a later pass.

## How it is used

The rider configures a leg ahead of time, with a network connection. During the leg the phone is on the motorcycle. The primary view is a glance: time left, the cushion, and what is next, in type that can be read at a glance.

That view is not read only. During the leg the rider still:

- adds or updates the cushion for a rest, gas, or food stop
- reorders bonuses
- adds or removes bonus locations

Those actions are taken at a stop, on the same phone screen. Each one changes the leg snapshot, and the glance cushion updates on the phone immediately.

The phone also spends two to three hours at a time with no network. A screen that is already open has to keep showing the loaded leg through that gap. The clock and the cushion move from data already on the phone.

While the network is up, those edits persist to Azure SQL. Saving them with no network is the offline enhancement below.

## During a leg

The glance shows the clock line, the remaining line, and the total line, plus the next stop. The figures match the current screen, documented in `docs/existing-functionality.md`.

On that same flow the rider can update a rest, gas, or food cushion, reorder bonuses, and add or remove a bonus. The glance cushion updates from the new snapshot without waiting on the server. When the network is up, the edit is saved and survives a reload.

Rest, gas, and food cushions are times that feed the cushion. The current tables store that kind of time as `LayoverMinutes` on a bonus. This pass keeps using that column.

Google Maps and Waze links, points, hours, description, visited, and the on-page checklist stay available when the rider is stopped. The checklist remains local to the phone, as it is today.

## Ahead of the leg

The same edits are how a leg is configured before it starts: which bonuses are included, their order, and the rest, gas, and food cushions. Route fetches run then, while the network is up, and the results sit on the snapshot the ride screen uses.

## Offline

Out of scope for the first pass. The stack already keeps the snapshot and the edit functions on the phone so this can be added without a new architecture.

- Persist the leg snapshot on the phone and open the ride screen from it, including after a reload with no network.
- Apply the same edits with no network: set a rest, gas, or food cushion, reorder bonuses, add a bonus, remove a bonus. Sync those changes when the network returns.
- A service worker, or the same kind of installed-app cache, plus a decision about how remaining time updates from GPS when Azure Maps cannot be reached. Adding or reordering a bonus during a gap leaves a hop without a new drive time until Azure Maps can be called. An on-device router is one possible answer. It is chosen here, not in the stack migration.

## Later

- Changes to the current cushion rules. The first pass keeps the calculations in `docs/existing-functionality.md`.
- Distinct storage for rest, gas, and food stops, if layover minutes on a bonus are no longer the right model.
- A single shared passphrase, or App Service authentication, in front of the page. One rider does not need a full identity provider.
- A map on the ride screen. Directions stay on the Azure Maps route API either way.
