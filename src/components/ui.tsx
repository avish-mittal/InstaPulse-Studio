"use client";

import React from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";

export function StatusAlert({
  type,
  message,
  onDismiss,
}: {
  type: "ok" | "err";
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      className={`mb-6 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
        type === "ok"
          ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-200"
          : "border-rose-500/30 bg-rose-500/[0.08] text-rose-200"
      }`}
    >
      <div className="flex items-center gap-2.5">
        {type === "ok" ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
        ) : (
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
        )}
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg p-1 text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-200"
          aria-label="Dismiss"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-rose-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? "border-rose-500 bg-rose-500"
          : "border-white/[0.14] bg-zinc-800"
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
          checked ? "translate-x-[18px]" : "translate-x-[3px]"
        }`}
      />
    </button>
  );
}

export function PillBadge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger" | "accent";
}) {
  const styles: Record<NonNullable<typeof tone>, string> = {
    neutral: "border-white/[0.08] bg-white/[0.04] text-zinc-300",
    success: "border-emerald-500/20 bg-emerald-500/10 text-emerald-300",
    warning: "border-amber-500/20 bg-amber-500/10 text-amber-300",
    danger: "border-rose-500/25 bg-rose-500/10 text-rose-300",
    accent: "border-rose-500/25 bg-rose-500/15 text-rose-200",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${styles[tone]}`}
    >
      {children}
    </span>
  );
}
