import "server-only";

import { getPrisma } from "./db";
import { roundPositionCoordinate, type PositionFix } from "./position-fix";

function fixKey(time: Date, latitude: unknown, longitude: unknown): string {
  return [
    time.getTime(),
    roundPositionCoordinate(Number(latitude)),
    roundPositionCoordinate(Number(longitude)),
  ].join("|");
}

/**
 * Append fixes in the order received, using their original capture times.
 * A retry of a fix already stored (same capture time and coordinates) is
 * skipped. The application lock serializes concurrent retries across servers.
 */
export async function savePositionFixes(fixes: PositionFix[]): Promise<void> {
  if (fixes.length === 0) return;
  await getPrisma().$transaction(
    async (tx) => {
      await tx.$executeRaw`
        DECLARE @result int;
        EXEC @result = sp_getapplock
          @Resource = N'RallyRiderPositionHistory',
          @LockMode = N'Exclusive',
          @LockOwner = N'Transaction',
          @LockTimeout = 10000;
        IF @result < 0 THROW 51000, 'Could not lock rider position history', 1;
      `;

      const times = fixes.map((fix) => new Date(fix.capturedAt));
      const existing = await tx.rallyRiderPosition.findMany({
        where: { UpdatedAt: { in: times } },
        select: { Latitude: true, Longitude: true, UpdatedAt: true },
      });
      const seen = new Set(
        existing.map((row) => fixKey(row.UpdatedAt, row.Latitude, row.Longitude)),
      );

      const rows: { Latitude: number; Longitude: number; UpdatedAt: Date }[] = [];
      fixes.forEach((fix, index) => {
        const time = times[index];
        const key = fixKey(time, fix.latitude, fix.longitude);
        if (seen.has(key)) return;
        seen.add(key);
        rows.push({
          Latitude: roundPositionCoordinate(fix.latitude),
          Longitude: roundPositionCoordinate(fix.longitude),
          UpdatedAt: time,
        });
      });

      if (rows.length > 0) {
        await tx.rallyRiderPosition.createMany({ data: rows });
      }
    },
    { maxWait: 10000, timeout: 30000 },
  );
}
