// The marker travels along the quadratic arc from the valley to the summit.
// The native progress element in the panel carries the accessible value.
export function GoalTrail({ fraction }: { fraction: number }) {
  const x = 24 + 452 * fraction;
  const y = 94 - 136 * fraction + 74 * fraction * fraction;
  const completed = `M24 94 Q${24 + 226 * fraction} ${94 - 68 * fraction} ${x} ${y}`;

  return (
    <svg className="progress-trail" viewBox="0 0 500 120" fill="none" aria-hidden="true">
      <g fill="currentColor">
        <circle cx="56" cy="38" r="1.4" /><circle cx="90" cy="48" r="1" />
        <circle cx="176" cy="28" r="1.6" /><circle cx="232" cy="40" r="1" />
        <circle cx="273" cy="15" r="1.2" /><circle cx="381" cy="24" r="1" />
        <circle cx="406" cy="12" r="1.4" /><circle cx="463" cy="55" r="1" />
        <path d="M119 16l1 5 5 1-5 1-1 5-1-5-5-1 5-1zM328 8l1 4 4 1-4 1-1 4-1-4-4-1 4-1z" />
      </g>
      <path d="M0 85 43 102 110 79 158 98 247 54 328 92 394 63 422 72 476 32 500 52V120H0Z" fill="#656095" />
      <path d="M66 120 110 79 158 98 247 54 203 120ZM298 120 394 63 365 116 476 32 446 120Z" fill="#464268" />
      <path d="M0 78 93 108 166 92 230 106 323 74 394 95 500 68V120H0Z" fill="#343057" />
      <path d="M0 98 101 111 169 102 307 112 412 91 462 97 500 86V120H0Z" fill="var(--progress-panel)" />
      <path d="M24 94Q250 26 476 32" stroke="currentColor" strokeDasharray="3 5" strokeWidth="1.6" />
      <path d={completed} stroke="var(--progress-accent)" strokeWidth="2.5" />
      <circle cx="476" cy="32" r="5" fill="var(--progress-panel)" stroke="currentColor" strokeWidth="2" />
      <circle cx={x} cy={y} r="14" fill="var(--progress-accent)" opacity=".18" />
      <circle cx={x} cy={y} r="7" fill="var(--progress-accent)" stroke="var(--progress-panel)" strokeWidth="2" />
    </svg>
  );
}
