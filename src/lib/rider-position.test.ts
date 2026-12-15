import { describe, expect, it } from "vitest";
import {
  latestRiderPositionOrderBy,
  positionFromRiderRow,
} from "./rider-position";

describe("latestRiderPositionOrderBy", () => {
  it("orders by UpdatedAt desc then Id desc for the newest fix", () => {
    expect(latestRiderPositionOrderBy).toEqual([
      { UpdatedAt: "desc" },
      { Id: "desc" },
    ]);
  });
});

describe("positionFromRiderRow", () => {
  it("returns finite non-zero coordinates", () => {
    expect(
      positionFromRiderRow({ Latitude: 41.123456, Longitude: -91.654321 }),
    ).toEqual({ latitude: 41.123456, longitude: -91.654321 });
  });

  it("accepts decimal-like string values from the driver", () => {
    expect(
      positionFromRiderRow({ Latitude: "40.5", Longitude: "-90.25" }),
    ).toEqual({ latitude: 40.5, longitude: -90.25 });
  });

  it("rejects the zero sentinel and non-finite values", () => {
    expect(positionFromRiderRow({ Latitude: 0, Longitude: 0 })).toBeNull();
    expect(
      positionFromRiderRow({ Latitude: Number.NaN, Longitude: -91 }),
    ).toBeNull();
    expect(
      positionFromRiderRow({ Latitude: 41, Longitude: Number.POSITIVE_INFINITY }),
    ).toBeNull();
    expect(
      positionFromRiderRow({ Latitude: "nope", Longitude: -91 }),
    ).toBeNull();
  });
});
