# Tech stack update plan

No application code changes until this plan is accepted. Hosting stays on Azure. Everything else can change, and the target below is the set of changes that replaces the current app without moving data or standing up a new host.

Product behavior is in `docs/feature-plan.md`. What the current app does is in `docs/existing-functionality.md`.

The current app is one phone screen, three SQL tables, and an Azure Maps directions call. The costly parts are the Azure SQL data and the directions cache, so those stay. The Angular client and the Express server are the parts that are hard for an agent to extend, so those go.

"AI native" here means a stack that a coding agent can rewrite and extend without fighting the framework: one language, one app, schema and domain logic in files the agent can read, and tests around the pure functions.

The client holds a serializable snapshot and applies changes to it locally. That is what lets the screen keep running through a multi-hour gap with no network, and what a later offline feature can persist and sync. The feature plan specifies that behavior. This plan specifies the mechanism.

## Target

| Layer | Choice |
| --- | --- |
| App | Next.js App Router, React, TypeScript. One project replaces `client/` and `server/`. |
| UI | Tailwind CSS. Local components. |
| Client state | One serializable snapshot. Changes are plain functions on that object, applied on the phone, then persisted through Prisma when the network is up. |
| Validation | Zod on every snapshot change and on external inputs. |
| Data | Prisma ORM with the SQL Server driver (`@prisma/adapter-mssql`), pointed at the existing Azure SQL database. |
| Maps | Azure Maps Route Directions `2025-01-01` (`POST /route/directions`). `dbo.RallyDirectionsCache` stays. Results are stored on the snapshot. |
| Domain logic | Plain TypeScript functions over the snapshot and a clock, with Vitest tests. Domain logic does not live in a React component and does not call Azure Maps. |
| Host | The existing Azure App Service `ibr-rally`, Linux, Node 22. Next.js `output: "standalone"`. |
| Deploy | The existing GitHub Actions workflow on push to `main`, rebuilt to publish the standalone bundle. |

One Node process serves the UI and the writes. There is no separate API project and no second framework. This migration does not add a service worker or an on-device routing engine.

## What stays

- **Azure App Service `ibr-rally`.** Same site, same publish path. The workflow still builds on GitHub Actions and deploys a zip. Startup becomes `node server.js` from the Next.js standalone output, with `PORT` left to App Service.
- **Azure SQL.** `dbo.RallyBonuses`, `dbo.RallyLeg`, and `dbo.RallyDirectionsCache` stay in place, including the rows. The app reads and writes the same columns documented in `docs/existing-functionality.md`.
- **Azure Maps account and cache table.** The call moves from Route Directions `1.0` (`GET /route/directions/json`, `travelTimeInSeconds`, `lengthInMeters`, latitude then longitude) to `2025-01-01` (`POST /route/directions`, GeoJSON with longitude then latitude). Drive time is `durationTrafficInSeconds`. Distance is `distanceInMeters`, still converted with 1609.34. Travel mode stays `driving`, the car profile the app uses today. Route `1.0` is retired on March 31, 2028. Cached rows are version `1.0` JSON, so a lookup that is not the new shape is a cache miss and is fetched again. The table and its coordinate key stay.
- **Secrets.** `DB_USER`, `DB_PASSWORD`, `DB_SERVER`, `DB_NAME`, and `AZURE_MAPS_KEY` remain App Service settings. They move from `server/.env` names into the Next.js process. No new secret store.

## What is replaced

- Angular 19, Angular Material, and flex-layout.
- The Express server, `server/db.js`, and `server/routes.js`.
- Hand-written SQL strings. Prisma talks to the existing tables. The directions-cache JSON column is an `NVARCHAR` string in Prisma, because the SQL Server connector has no `Json` type. The app parses that string.
- A UI that asks the server again on each clock tick. After the snapshot is loaded, the client computes from that snapshot and the device clock. A change updates the snapshot on the phone first.

## Why this shape

Next.js stays because the writes, Azure SQL, and Azure Maps still need a server, and App Service already runs one Node process. The screen is a client view inside that same app so a loaded page keeps working through a network gap, and so a local change is reflected before a request returns.

Prisma 7 supports Azure SQL as a managed database and SQL Server 2017 and later. Introspection (`prisma db pull`) attaches the client to the tables that already exist. Drizzle's SQL Server driver is still a release candidate, so it is the wrong dependency for a database we do not want to gamble on.

Domain rules become pure functions of the snapshot and a clock. Vitest locks those functions, so later UI work does not silently change them.

Azure Static Web Apps, a second database, and a container platform would all be new hosting work. App Service already runs Node and already receives this repo's zip.

## Migration

Production deploys on every push to `main`. The rewrite happens on a branch. `main` keeps deploying the current app until cutover. The database is shared the whole time, and the branch does not run a migration that recreates tables.

Prisma is introduced by introspection, then baselined. The first schema change, if one is ever required, is a reviewed migration after that baseline. The stack migration itself does not need a schema change.

1. **Scaffold.** Next.js app, Tailwind, Zod, Vitest, Prisma client from the live schema. A read of the existing tables. One hop is proven against Route Directions `2025-01-01`, including a cache miss on an existing `1.0` row.
2. **Snapshot.** Load those rows into the snapshot type. Round-trip one existing write (include, ordinal, or layover) through a snapshot function and Prisma.
3. **Cutover.** Replace the GitHub Actions workflow with a standalone Next.js deploy to `ibr-rally`. Delete `client/` and `server/` in that same change. Set the App Service startup command to `node server.js` and keep build-on-deploy off, because the zip is already built.

Screen behavior on top of this stack is `docs/feature-plan.md`.

Local development is `next dev` with the same database settings. There is no proxy between a dev server on port 4200 and an API on port 3000.

### Definition of done

- The new app deploys to `ibr-rally` and the old Angular bundle is gone.
- Prisma reads and writes the existing tables. The three tables and the cached directions rows are unchanged.
- A loaded snapshot is enough for the client to compute without another server call.
- A snapshot change persists through Prisma when the network is up.
- Vitest covers the pure functions the client uses for that computation.

## Repo shape after cutover

```
src/app/                the UI
src/lib/snapshot.ts     snapshot type and its functions
src/lib/cushion.ts      time math over a snapshot and a clock
src/lib/routes.ts       Azure Maps and the directions cache
src/lib/db.ts           Prisma client
prisma/schema.prisma    introspected from Azure SQL
```
