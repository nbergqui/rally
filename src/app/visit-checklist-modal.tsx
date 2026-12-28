"use client";

import { useEffect, useId, useRef } from "react";
import type { StopType } from "../lib/snapshot";

export type ChecklistType = "bonus" | StopType;

export const checklists: Record<
  ChecklistType,
  { title: string; items: string[] }
> = {
  bonus: {
    title: "Bonus",
    items: [
      "Check Rally Book",
      "Picture: Angle, Distance",
      "Submit Bonus (Audio, Lat, Lon)",
      "Pack Flag!",
    ],
  },
  meal: {
    title: "Meal",
    items: [
      "Start Clock",
      "Picture: Flag, Food, Menu",
      "End Clock",
      "Submit Bonus (Time, Lat, Lon)",
      "Pack Flag!",
    ],
  },
  rest: {
    title: "Rest",
    items: [
      "Start Clock",
      "Aux Power Off",
      "Bubbler Off",
      "Bubbler On",
      "Aux Power On",
      "Picture: Rider's Choice",
      "End Clock",
      "Submit Bonus (Time, Lat, Lon)",
    ],
  },
  gas: { title: "Gas", items: ["Reset Odometer"] },
};

const allItems = ["Trash", "Snack", "Yeti", "Gear Change", "Helmet Charger"];

export function VisitChecklistModal({
  type,
  stopName,
  checks,
  onToggle,
  onVisit,
  onClose,
}: {
  type: ChecklistType;
  stopName: string;
  checks: Record<string, boolean>;
  onToggle: (item: string, checked: boolean) => void;
  onVisit: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const allTitleId = useId();
  const checklist = checklists[type];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    dialog.focus();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="visit-checklist-modal"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="border-b border-neutral-200 bg-neutral-100 px-4 py-3">
        <h2 id={titleId} className="text-xl font-semibold">
          {checklist.title} checklist
        </h2>
        <p id={descriptionId} className="mt-1 text-base text-neutral-700 [overflow-wrap:anywhere]">
          {stopName}
        </p>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-2">
        <ul>
          {checklist.items.map((item) => (
            <li key={item}>
              {type === "rest" && item === "Bubbler On" ? (
                <hr className="my-2 border-neutral-200" />
              ) : null}
              <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1 text-lg">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={checks[item] ?? false}
                  onChange={(event) => onToggle(item, event.target.checked)}
                />
                {item}
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-2 border-t border-neutral-200 pt-3">
          <h3 id={allTitleId} className="text-lg font-semibold">
            All
          </h3>
          <ul aria-labelledby={allTitleId}>
            {allItems.map((item) => (
              <li key={item}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1 text-lg">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0"
                    checked={checks[item] ?? false}
                    onChange={(event) => onToggle(item, event.target.checked)}
                  />
                  {item}
                </label>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="flex gap-3 border-t border-neutral-200 px-4 py-3">
        <button
          type="button"
          className="min-h-11 flex-1 rounded border border-neutral-400 px-4 text-lg"
          onClick={onClose}
        >
          Close
        </button>
        <button
          type="button"
          className="min-h-11 flex-1 rounded bg-neutral-800 px-4 text-lg text-white"
          onClick={onVisit}
        >
          Visit
        </button>
      </div>
    </dialog>
  );
}
