/** A ghost outline drawn with a dashed stroke: the product's "delegated" motif in miniature. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        d="M5 20.5V10a7 7 0 0 1 14 0v10.5l-2.33-1.75-2.34 1.75L12 18.75l-2.33 1.75-2.34-1.75z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
        strokeDasharray="3 2.2"
      />
      <circle cx="9.5" cy="10.5" r="1.25" fill="currentColor" />
      <circle cx="14.5" cy="10.5" r="1.25" fill="currentColor" />
    </svg>
  );
}
