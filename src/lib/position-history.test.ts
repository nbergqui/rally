import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PositionFix } from "./position-fix";

const fake = vi.hoisted(() => {
  type Row = { Latitude: number; Longitude: number; UpdatedAt: Date };
  const state = {
    rows: [] as Row[],
    failInsert: false,
    chain: Promise.resolve() as Promise<unknown>,
    locks: 0,
  };

  const prisma = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      // Serialize transactions as the SQL Server application lock does.
      const previous = state.chain;
      let release!: () => void;
      state.chain = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      const working = state.rows.slice();
      const tx = {
        $executeRaw: async () => {
          state.locks += 1;
          return 0;
        },
        rallyRiderPosition: {
          findMany: async ({
            where,
          }: {
            where: { UpdatedAt: { in: Date[] } };
          }) => {
            const times = new Set(where.UpdatedAt.in.map((d) => d.getTime()));
            return working.filter((row) => times.has(row.UpdatedAt.getTime()));
          },
          createMany: async ({ data }: { data: Row[] }) => {
            if (state.failInsert) throw new Error("insert failed");
            for (const row of data) {
              working.push({
                ...row,
                Latitude: Number(row.Latitude.toFixed(6)),
                Longitude: Number(row.Longitude.toFixed(6)),
              });
            }
            return { count: data.length };
          },
        },
      };
      try {
        const result = await fn(tx);
        state.rows = working;
        return result;
      } finally {
        release();
      }
    },
  };
  return { state, prisma };
});

vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ getPrisma: () => fake.prisma }));

import { savePositionFixes } from "./position-history";

function fix(index: number, latitude = 40.1234567): PositionFix {
  return {
    id: `fix-${index}`,
    latitude,
    longitude: -75.7654321,
    capturedAt: new Date(Date.UTC(2026, 11, 28, 4, index * 5)).toISOString(),
  };
}

beforeEach(() => {
  fake.state.rows = [];
  fake.state.failInsert = false;
  fake.state.chain = Promise.resolve();
  fake.state.locks = 0;
});

describe("savePositionFixes", () => {
  it("appends each fix in order with its original capture time", async () => {
    const fixes = [fix(0), fix(1), fix(2)];
    await savePositionFixes(fixes);

    // The rider did not move, but every fix is a separate history row.
    expect(fake.state.rows).toHaveLength(3);
    expect(fake.state.rows.map((row) => row.UpdatedAt.toISOString())).toEqual(
      fixes.map((item) => item.capturedAt),
    );
    expect(fake.state.rows[0].Latitude).toBe(40.123457);
    expect(fake.state.rows[0].Longitude).toBe(-75.765432);
    expect(fake.state.locks).toBe(1);
  });

  it("skips fixes already saved when a batch is retried", async () => {
    await savePositionFixes([fix(0), fix(1)]);
    await savePositionFixes([fix(0), fix(1), fix(2), fix(2)]);
    expect(fake.state.rows.map((row) => row.UpdatedAt.toISOString())).toEqual(
      [fix(0), fix(1), fix(2)].map((item) => item.capturedAt),
    );
  });

  it("stores a fix once when concurrent requests retry it", async () => {
    await Promise.all([
      savePositionFixes([fix(0), fix(1)]),
      savePositionFixes([fix(0), fix(1)]),
    ]);
    expect(fake.state.rows).toHaveLength(2);
  });

  it("rolls back a failed batch so the retry can save it", async () => {
    fake.state.failInsert = true;
    await expect(savePositionFixes([fix(0)])).rejects.toThrow("insert failed");
    expect(fake.state.rows).toEqual([]);

    fake.state.failInsert = false;
    await savePositionFixes([fix(0)]);
    expect(fake.state.rows).toHaveLength(1);
  });
});
