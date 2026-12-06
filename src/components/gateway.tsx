import { useId } from "react";
import { cn } from "@/lib/utils";

// A small nod to Sarvam's brand motif, the gateway: a scalloped flower form
// with a soft indigo or green gradient. Drawn here as a simple shape (not the
// brand's own artwork) and used sparingly: step badges, a "running" marker,
// and a faint corner accent.

const LOBES = 10;

/** A scalloped circle: round lobes with a small sharp point between each, in a 100×100 box. */
function gatewayPath(lobes = LOBES): string {
  const c = 50;
  const pt = (r: number, a: number) => `${(c + r * Math.cos(a)).toFixed(2)} ${(c + r * Math.sin(a)).toFixed(2)}`;
  const step = (2 * Math.PI) / lobes;
  let d = `M ${pt(50, -Math.PI / 2)}`;
  for (let i = 0; i < lobes; i++) {
    const a0 = -Math.PI / 2 + i * step;
    const a1 = a0 + step;
    // From a point, dip in, swell into a round lobe, and back out to the next point.
    d += ` C ${pt(40, a0 + step * 0.06)} ${pt(47, a0 + step * 0.22)} ${pt(46.5, a0 + step / 2)}`;
    d += ` C ${pt(47, a1 - step * 0.22)} ${pt(40, a1 - step * 0.06)} ${pt(50, a1)}`;
  }
  return `${d} Z`;
}

const PATH = gatewayPath();
const TONES = {
  indigo: ["#fafcff", "#d2dff9", "#81a0e9"],
  green: ["#f2f8eb", "#c8e4b0", "#83c040"],
} as const;

export function Gateway({
  size = 24,
  tone = "indigo",
  className,
  children,
  pulse = false,
}: {
  size?: number;
  tone?: keyof typeof TONES;
  className?: string;
  children?: React.ReactNode;
  pulse?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  const [a, b, c] = TONES[tone];
  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden className={cn("absolute inset-0", pulse && "animate-pulse")}>
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={a} />
            <stop offset="45%" stopColor={b} />
            <stop offset="100%" stopColor={c} />
          </linearGradient>
        </defs>
        <path d={PATH} fill={`url(#g${id})`} />
      </svg>
      {children != null && <span className="relative">{children}</span>}
    </span>
  );
}
