import { memo, useEffect, useRef } from 'react';
import type { getRoundState } from './model';

type Phase = ReturnType<typeof getRoundState>['phase'];

// The server clock drives phase changes. The illustration never runs its own clock.
export const RoundSky = memo(function RoundSky({ phase }: { phase: Phase }) {
  const sky = useRef<SVGSVGElement>(null);
  const previous = useRef(phase);

  useEffect(() => {
    if (previous.current === phase) return;
    previous.current = phase;
    const root = sky.current;
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!root || !preference || preference.matches) return;

    let stopped = false;
    let timeline: gsap.core.Timeline | undefined;
    function stop() {
      stopped = true;
      timeline?.revert();
    }
    preference.addEventListener('change', stop);
    void import('gsap').then(({ gsap }) => {
      if (stopped) return;
      timeline = gsap.timeline({ defaults: { ease: 'power2.out' } })
        .from(root.querySelector('[data-orb]'), { y: 16, duration: 0.4 })
        .from(root.querySelector('[data-ridge]'), { y: 6, duration: 0.3 }, 0.08);
    }, () => { /* Keep the static landscape if the optional chunk is unavailable. */ });
    return () => {
      preference.removeEventListener('change', stop);
      stop();
    };
  }, [phase]);

  return (
    <svg className="study-sky" ref={sky} viewBox="0 0 360 260" aria-hidden="true" fill="none">
      <g stroke="#e2dcff" strokeWidth=".8" opacity=".4">
        <path d="m107 69 40-29 29 16 25-34 20 8M271 17l-18 36" />
        <path d="M85 181Q152 25 365 35" strokeDasharray="2 6" />
      </g>
      <g fill="#f9f4ff">
        <circle cx="107" cy="69" r="1.8"/><circle cx="147" cy="40" r="2.3"/>
        <circle cx="176" cy="56" r="1.7"/><circle cx="201" cy="22" r="2"/>
        <circle cx="221" cy="30" r="1.3"/><circle cx="331" cy="58" r="1.3"/>
        <circle cx="257" cy="43" r="1.1"/><circle cx="62" cy="97" r="1.4"/>
        <path d="m193 89 1.5 6 6 1.5-6 1.5-1.5 6-1.5-6-6-1.5 6-1.5ZM305 15l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z"/>
      </g>
      <g data-orb="" fill="var(--timer-accent)">
        <circle cx="274" cy="104" r="75" opacity=".06"/>
        <circle cx="274" cy="104" r="57" opacity=".12"/>
        <circle cx="274" cy="104" r="42"/>
      </g>
      <path d="m18 217 125-72 26 13 54-38 31 18 29-16 18 11 60-51v180H18Z" fill="#68618e"/>
      <path d="m143 145-26 58 52-45 54-38-25 46 56-28 29-16-9 27 27-16 60-51v180H18l80-76Z" fill="#46416a"/>
      <path d="m0 235 99-43 48 4 58-29 22 7 51-24 52-7 31-26v145H0Z" fill="#312c50"/>
      <g data-ridge="">
        <path d="m0 255 101-29 70-5 44-25 50-13 40-5 56-29v120H0Z" fill="#191830"/>
        <path d="M285 182v-24h33v18M282 157a19.5 19.5 0 0 1 39 0Z" fill="#191830"/>
        <path d="M282 157h39M300 138q-9 5-9 19" stroke="#9e92c1" strokeWidth="1.5"/>
        <path d="m292 144-13-14 4-4 15 13" fill="#191830"/>
        <path d="M290 165h4m4 0h4m4 0h4" stroke="var(--timer-accent)" strokeWidth="4"/>
        <path d="M101 262q30-22 96-24t38-21q-17-13 54-25" stroke="var(--timer-accent)" strokeDasharray="3 5" strokeWidth="1.5"/>
        <circle cx="289" cy="192" r="3" fill="var(--timer-accent)"/>
      </g>
    </svg>
  );
});
