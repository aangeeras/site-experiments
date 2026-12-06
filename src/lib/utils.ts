import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Small touches from Sarvam's own palette (sarvam.ai: indigo scale, white to
// indigo-50 card gradient): a soft card shadow, and a clear selected state.
export const CARD = "bg-gradient-to-b from-white to-[#fafcff] shadow-[0_1px_2px_rgba(16,24,40,.04),0_10px_30px_-18px_rgba(66,80,213,.22)]";
export const SELECTABLE = "bg-white shadow-sm transition-[box-shadow,border-color,background-color] hover:border-[#a7c0f1] hover:shadow-md";
export const SELECTED = "border-[#556adc] bg-[#e8effc]/60 shadow-md ring-2 ring-[#556adc]/25";
/** Sarvam's call-to-action gradient (deep indigo to indigo), for the main action on a step. */
export const BRAND_BUTTON = "bg-gradient-to-r from-[#252a6b] to-[#4250d5] text-white shadow-md hover:from-[#2a3080] hover:to-[#556adc]";
