"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  clockDraftFromMinutes,
  formatClockMinutes,
  integerDraftFromValue,
  numberModalViewportBox,
  parseClockDraft,
  parseIntegerDraft,
  sanitizeClockDraft,
  sanitizeIntegerDraft,
  type ClockPeriod,
} from "../lib/number-input";

type IntegerFieldProps = {
  label: string;
  value: number;
  min?: number;
  max?: number;
  displayValue?: string;
  onConfirm: (value: number) => void;
};

type ClockFieldProps = {
  label: string;
  value: number;
  onConfirm: (minutes: number) => void;
};

export function NumberField({
  label,
  value,
  min,
  max,
  displayValue,
  onConfirm,
}: IntegerFieldProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="number-field min-h-11 min-w-24 border border-neutral-400 bg-white px-2 py-2 text-left text-lg"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {displayValue ?? String(value)}
      </button>
      {open ? (
        <NumberInputModal
          title={label}
          mode="integer"
          value={value}
          min={min}
          max={max}
          onDone={(next) => {
            onConfirm(next);
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

export function ClockField({ label, value, onConfirm }: ClockFieldProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="number-field min-h-11 min-w-28 border border-neutral-400 bg-white px-2 py-2 text-left text-lg"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {formatClockMinutes(value)}
      </button>
      {open ? (
        <NumberInputModal
          title={label}
          mode="clock"
          value={value}
          onDone={(next) => {
            onConfirm(next);
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

type NumberInputModalProps = {
  title: string;
  onDone: (value: number) => void;
  onCancel: () => void;
} & (
  | { mode: "integer"; value: number; min?: number; max?: number }
  | { mode: "clock"; value: number }
);

/**
 * iPhone Chrome blurs the focused keypad field on pointer down. That dismisses
 * the keyboard, the visual viewport jumps, and the following click never lands
 * on Done or Cancel. Keep the field focused until the tap completes.
 */
function keepKeypadFocus(event: { preventDefault: () => void }) {
  event.preventDefault();
}

export function NumberInputModal(props: NumberInputModalProps) {
  const { title, onDone, onCancel } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const errorId = useId();
  const [integerDraft, setIntegerDraft] = useState(() =>
    props.mode === "integer" ? integerDraftFromValue(props.value) : "",
  );
  const initialClock =
    props.mode === "clock" ? clockDraftFromMinutes(props.value) : null;
  const [clockTime, setClockTime] = useState(initialClock?.time ?? "");
  const [clockPeriod, setClockPeriod] = useState<ClockPeriod>(
    initialClock?.period ?? "AM",
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    const pinToVisibleWindow = () => {
      const viewport = window.visualViewport;
      const box = numberModalViewportBox(
        viewport
          ? { offsetTop: viewport.offsetTop, height: viewport.height }
          : null,
        window.innerHeight,
      );
      dialog.style.top = `${box.top}px`;
      dialog.style.maxHeight = `${box.maxHeight}px`;
    };
    pinToVisibleWindow();
    window.visualViewport?.addEventListener("resize", pinToVisibleWindow);
    window.visualViewport?.addEventListener("scroll", pinToVisibleWindow);
    window.addEventListener("resize", pinToVisibleWindow);
    const input = inputRef.current;
    input?.focus();
    input?.select();
    return () => {
      window.visualViewport?.removeEventListener("resize", pinToVisibleWindow);
      window.visualViewport?.removeEventListener("scroll", pinToVisibleWindow);
      window.removeEventListener("resize", pinToVisibleWindow);
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  function confirm() {
    if (props.mode === "integer") {
      const parsed = parseIntegerDraft(integerDraft, {
        min: props.min,
        max: props.max,
      });
      if (parsed == null) {
        setError("Enter a valid number");
        inputRef.current?.focus();
        return;
      }
      onDone(parsed);
      return;
    }
    const parsed = parseClockDraft(clockTime, clockPeriod);
    if (parsed == null) {
      setError("Enter a valid time");
      inputRef.current?.focus();
      return;
    }
    onDone(parsed);
  }

  function clearDraft() {
    if (props.mode === "integer") setIntegerDraft("");
    else setClockTime("");
    setError(null);
    inputRef.current?.focus();
  }

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="number-input-modal"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <div className="border-b border-neutral-200 bg-neutral-100 px-4 py-3">
        <h2 id={titleId} className="text-xl font-semibold">
          {title}
        </h2>
      </div>
      <div className="px-4 py-4">
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="done"
          pattern="[0-9]*"
          aria-invalid={error != null}
          aria-describedby={error ? errorId : undefined}
          className="w-full border border-neutral-400 px-3 py-3 text-3xl"
          value={props.mode === "integer" ? integerDraft : clockTime}
          onChange={(event) => {
            setError(null);
            if (props.mode === "integer") {
              setIntegerDraft(sanitizeIntegerDraft(event.target.value));
            } else {
              setClockTime(sanitizeClockDraft(event.target.value));
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              confirm();
            }
          }}
        />
        {props.mode === "clock" ? (
          <div className="mt-3 flex gap-3">
            {(["AM", "PM"] as const).map((period) => (
              <button
                key={period}
                type="button"
                className={`min-h-11 flex-1 border px-4 text-lg ${
                  clockPeriod === period
                    ? "border-neutral-800 bg-neutral-800 text-white"
                    : "border-neutral-400"
                }`}
                onPointerDown={keepKeypadFocus}
                onClick={() => setClockPeriod(period)}
              >
                {period}
              </button>
            ))}
          </div>
        ) : null}
        {error ? (
          <p id={errorId} className="mt-2 text-base text-red-600" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          className="mt-4 min-h-14 w-full rounded border border-neutral-800 bg-white px-4 text-xl"
          onPointerDown={keepKeypadFocus}
          onClick={clearDraft}
        >
          Clear
        </button>
      </div>
      <div className="flex gap-3 border-t border-neutral-200 px-4 py-3">
        <button
          type="button"
          className="min-h-11 flex-1 rounded border border-neutral-400 px-4 text-lg"
          onPointerDown={keepKeypadFocus}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="min-h-11 flex-1 rounded bg-neutral-800 px-4 text-lg text-white"
          onPointerDown={keepKeypadFocus}
          onClick={confirm}
        >
          Done
        </button>
      </div>
    </dialog>
  );
}
