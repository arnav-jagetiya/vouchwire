export interface LoadingSkeletonProps {
  lines?: number;
  label?: string;
}

/** Accessible reduced-motion-safe loading placeholder reserving vertical rhythm. */
export function LoadingSkeleton({ lines = 4, label = 'Loading content' }: LoadingSkeletonProps) {
  return (
    <div className="ui-skeleton-group" role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: lines }, (_, index) => (
        <div
          key={index}
          className="ui-skeleton-line"
          style={{ width: `${Math.max(48, 100 - (index % 3) * 18)}%` }}
        />
      ))}
    </div>
  );
}
