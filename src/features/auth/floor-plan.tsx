import { useEffect, useRef } from 'react';

const desks = [[76, 69], [242, 69], [76, 195], [242, 195]];
const seats = [[11, -16], [51, -16], [11, 51], [51, 51]];

export function FloorPlan() {
  const plan = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const root = plan.current;
    const motion = window.matchMedia?.('(min-width: 781px) and (prefers-reduced-motion: no-preference)');
    if (!root || !motion?.matches) return;

    let cancelled = false;
    let timeline: gsap.core.Timeline | undefined;
    function stop() {
      cancelled = true;
      timeline?.revert();
    }
    motion.addEventListener('change', stop);
    void import('gsap').then(({ gsap }) => {
      if (cancelled) return;
      timeline = gsap.timeline({ defaults: { ease: 'power2.out' } })
        .from(root.querySelector('[data-path]'), { strokeDashoffset: 36, duration: .54 })
        .from(root.querySelector('circle'), { attr: { r: 25 }, opacity: .1, duration: .28 }, .32);
    }, () => { /* The static map works without the animation chunk. */ });
    return () => {
      motion.removeEventListener('change', stop);
      stop();
    };
  }, []);

  return (
    <svg ref={plan} viewBox="0 0 400 310" className="auth-art" aria-hidden="true" fill="none" stroke="currentColor">
      <path d="M187 288H24V22H376V288H213M24 68H16M376 68H384M24 242H16M376 242H384" />
      <path data-path="" d="M200 282V165Q200 151 214 151H304V131" className="auth-route" strokeDasharray="4 5" />
      <path d="M193 275L200 268L207 275" className="auth-route" />
      {desks.map(([x, y]) => (
        <g key={x + '-' + y} transform={`translate(${x} ${y})`}>
          <rect width="82" height="46" rx="6" fill="currentColor" fillOpacity=".1" />
          {seats.map(([left, top]) => (
            <rect key={left + '-' + top} x={left} y={top} width="20" height="11" rx="4"
              className={x === 242 && y === 69 && left === 51 && top === 51 ? 'auth-destination' : undefined} />
          ))}
        </g>
      ))}
      <circle cx="303" cy="126" r="16" className="auth-route" />
    </svg>
  );
}
