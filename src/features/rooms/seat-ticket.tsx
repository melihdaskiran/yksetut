import { useEffect, useRef } from "react";

// The sky is decorative. Changing a seat never waits for the animation bundle.
export function SeatTicket({
  label, caption = "SANDALYE", className = "etut-ticket",
}: { label: string; caption?: string; className?: string }) {
  const ticket = useRef<HTMLDivElement>(null);
  const previous = useRef(label);

  useEffect(() => {
    if (previous.current === label) return;
    previous.current = label;
    const root = ticket.current;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!root || motion.matches) return;

    let cancelled = false;
    let timeline: gsap.core.Timeline | undefined;
    function stop() {
      cancelled = true;
      timeline?.revert();
    }
    motion.addEventListener("change", stop);
    void import("gsap").then(({ gsap }) => {
      if (cancelled) return;
      timeline = gsap.timeline({ defaults: { ease: "power2.out" } })
        .from(root.querySelector("strong"), { y: 6, opacity: 0.5, duration: 0.18 })
        .from(root.querySelector(".etut-moon"), { y: 8, duration: 0.28 }, 0.04);
    }, () => { /* The static ticket remains usable offline. */ });
    return () => {
      motion.removeEventListener("change", stop);
      stop();
    };
  }, [label]);

  return (
    <div className={className} ref={ticket} aria-hidden="true">
      <svg viewBox="0 0 340 126" preserveAspectRatio="xMaxYMid slice" fill="none">
        <g fill="currentColor">
          <circle cx="158" cy="43" r="1.5" /><circle cx="205" cy="16" r="1" />
          <circle cx="237" cy="59" r="1" /><circle cx="311" cy="27" r="1.4" />
          <circle cx="139" cy="17" r="1" /><circle cx="185" cy="73" r="1" />
          <path d="M215 31l1.5 6 5.5 1.5-5.5 1.5-1.5 6-1.5-6-5.5-1.5 5.5-1.5z" />
        </g>
        <circle className="etut-moon" cx="273" cy="55" r="29" fill="var(--et-accent)" />
        <path d="M90 124l72-43 15 5 35-31 8 7 17-12 47 33 57-43v90H90Z" fill="#68618e" />
        <path d="M184 126l50-59 3-17 47 33 57-43v90Z" fill="#46416a" />
        <path d="M0 98l59 10 59-13 19 8 50-22 35 12 42-22 18-3 17-13 45 18v58H0Z" fill="#353258" />
        <path d="M0 113l102-9 58 9 52-11 20 2 74-24 37-18v68H0Z" fill="var(--et-panel)" />
        <path d="M146 126q70-7 84-18t50-20l38-13" stroke="var(--et-accent)" strokeDasharray="3 4" />
        <circle cx="318" cy="75" r="3" fill="var(--et-accent)" />
      </svg>
      <span>{caption}</span>
      <strong>{label}</strong>
    </div>
  );
}
