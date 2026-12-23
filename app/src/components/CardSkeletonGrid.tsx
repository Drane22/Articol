/** Placeholders with the outline of album cards, so the page keeps its height
 * when the covers arrive. */
export function CardSkeletonGrid({ count }: { count: number }) {
  return (
    <div className="recommendation-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="loading-card" style={{ animationDelay: `${(index % 6) * 70}ms` }}>
          <div className="loading-card__cover" />
          <div className="loading-card__copy">
            <span className="loading-card__line loading-card__line--title" />
            <span className="loading-card__line loading-card__line--artist" />
          </div>
        </div>
      ))}
    </div>
  );
}
