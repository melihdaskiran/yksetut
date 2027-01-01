import { validRoomCapacity } from './room-limits';

function DeskPlan({ capacity }: { capacity: number }) {
  const desks = Math.ceil(capacity / 10);
  const columns = Math.ceil(capacity / (desks * 2));
  const width = 32 * columns;

  return (
    <svg aria-hidden="true" viewBox={`0 0 ${width + 12} ${desks * 96}`}>
      {Array.from({ length: desks }, (_, index) => (
        <g key={index} transform={`translate(6 ${index * 96})`}>
          <rect x="1" y="26" width={width - 2} height="44" rx="7" fill="var(--room-panel)" stroke="currentColor" />
          <path d={`M8 48H${width - 8}`} stroke="currentColor" strokeDasharray="3 3" opacity=".45" />
          {index === 0 && <text x="16" y="41" textAnchor="middle" fill="var(--room-accent)" fontSize="12" fontWeight="700">01</text>}
        </g>
      ))}
      {Array.from({ length: capacity }, (_, seat) => {
        const x = 22 + Math.floor(seat / 2) % columns * 32;
        const y = Math.floor(seat / (2 * columns)) * 96 + (seat % 2 ? 81 : 15);
        return (
          <g key={seat} transform={`translate(${x} ${y}) rotate(${seat % 2 ? 180 : 0})`}
            stroke={seat === 0 ? 'var(--room-accent)' : 'currentColor'} strokeWidth="1.5">
            <rect x="-9" y="-7" width="18" height="14" rx="4" fill={seat === 0 ? 'var(--room-accent)' : 'none'} />
            <path d="M-12 -5 Q-12 -11 -6 -11 H6 Q12 -11 12 -5" fill="none" strokeLinecap="round" />
          </g>
        );
      })}
    </svg>
  );
}

export function RoomSetupPreview({ capacity }: { capacity: number }) {
  const valid = validRoomCapacity(capacity);
  return (
    <aside className="room-setup-preview" aria-label="Oturma planı">
      <div className="room-setup-plan">{valid && <DeskPlan capacity={capacity} />}</div>
      <div aria-live="polite" aria-atomic="true">
        <strong>1. sandalye senin</strong>
        <span>{valid ? `${capacity - 1} boş sandalye` : 'Kapasite 2–50 kişi olmalı'}</span>
      </div>
    </aside>
  );
}
