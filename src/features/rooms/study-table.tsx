import { Armchair, UsersRound } from 'lucide-react';
import { memo, useId } from 'react';
import { Card } from '@/components/ui/card';
import './study-table.css';

type StudyTableProps = {
  capacity: number;
  occupiedSeats: readonly number[];
  ownSeat: number;
  username?: string;
  currentPhase: 'waiting' | 'focus' | 'break' | 'finished';
  seatLabel?: string;
};

type SeatState = 'own' | 'occupied' | 'empty';
type TableSide = 'north' | 'east' | 'south' | 'west';

const seatLabels: Record<SeatState, string> = {
  own: 'Sen',
  occupied: 'Dolu',
  empty: 'Boş',
};

const sideLabels: Record<TableSide, string> = {
  north: 'Üst kenar',
  east: 'Sağ kenar',
  south: 'Alt kenar',
  west: 'Sol kenar',
};

function tableSides(capacity: number): Record<TableSide, number[]> {
  const seats = Array.from({ length: capacity }, (_, index) => index + 1);
  if (capacity <= 16) {
    const split = Math.ceil(capacity / 2);
    return { north: seats.slice(0, split), east: [], south: seats.slice(split), west: [] };
  }

  const shortSide = Math.min(8, Math.round(capacity / 4));
  const longSide = Math.ceil((capacity - 2 * shortSide) / 2);
  return {
    north: seats.slice(0, shortSide),
    east: seats.slice(shortSide, shortSide + longSide),
    south: seats.slice(shortSide + longSide, 2 * shortSide + longSide),
    west: seats.slice(2 * shortSide + longSide),
  };
}

const DeskSupplies = memo(function DeskSupplies() {
  return (
    <svg viewBox="0 0 360 110" fill="none" aria-hidden="true">
      <g transform="translate(31 28) rotate(-12)">
        <rect y="9" width="55" height="70" rx="4" fill="#1c1932" />
        <rect y="5" width="55" height="70" rx="4" fill="#bfb3d4" />
        <rect width="55" height="70" rx="4" fill="#7b73ac" />
        <path d="M7 0v70" stroke="#494577" strokeWidth="3" />
        <path d="m18 32 9-13 11 8 6-12" stroke="#e0dbfc"/>
        <circle cx="27" cy="19" r="2.5" fill="var(--table-accent)"/>
        <path d="M17 46h26m-26 6h20" stroke="#e0dbfc" strokeWidth="2" />
      </g>
      <g transform="translate(122 10) rotate(4 58 44)">
        <rect x="-4" y="5" width="124" height="88" rx="6" fill="#241e40"/>
        <path d="M0 2q34-5 58 2 24-7 58-2v83q-34-5-58 2-24-7-58-2Z" fill="#e0dded"/>
        <path d="M58 4q24-7 58-2v83q-34-5-58 2Z" fill="#bbb7d6"/>
        <path d="M8 17h25M8 29h40M8 37h35M8 45h40M8 53h19M8 65h36M8 73h29M68 58h40m-40 7h33m-33 7h23" stroke="#797599" strokeWidth="1.6"/>
        <path d="M7 17h29" stroke="var(--table-accent)" strokeWidth="6" opacity=".7"/>
        <path d="M70 13v32h38M74 39l9-15 9 6 12-16" stroke="#605d84" strokeWidth="2"/>
        <path d="M60 3v88l4-4 4 4V3" fill="#7264a4"/>
        <g transform="translate(122 47) rotate(27)">
          <path d="M0 0v48l3 8 3-8V0Z" fill="var(--table-accent)"/>
          <path d="M0 4h6M2 54h2" stroke="#28233e" strokeWidth="3"/>
        </g>
      </g>
      <circle cx="303" cy="56" r="30" fill="#211b36" opacity=".64"/>
      <circle cx="324" cy="61" r="7" stroke="#cecbea" strokeWidth="5"/>
      <circle cx="303" cy="52" r="21" stroke="#e9e5ff" strokeWidth="5" fill="#663f39"/>
      <path d="M289 51a14 14 0 0 1 20-12" stroke="#c88c64" strokeWidth="3" strokeLinecap="round"/>
    </svg>
  );
});

export function StudyTable({
  capacity,
  occupiedSeats,
  ownSeat,
  username,
  currentPhase,
  seatLabel,
}: StudyTableProps) {
  const headingId = useId();
  const sides = tableSides(capacity);
  const occupied = new Set(occupiedSeats);
  const seated = Object.values(sides).flat().filter((seat) => seat === ownSeat || occupied.has(seat)).length;
  const allSides = sides.east.length > 0;
  const mySeatName = seatLabel || `${ownSeat}. sandalye`;
  const name = username?.trim();

  return (
    <Card className="study-table" role="region" aria-labelledby={headingId}>
      <header className="study-table-heading">
        <h2 id={headingId}><Armchair size={17} aria-hidden="true" /> Masa düzeni</h2>
        <span className="study-table-capacity">
          <UsersRound size={15} aria-hidden="true" />
          <span aria-label={`${capacity} sandalyenin ${seated} tanesi dolu`}>{seated}/{capacity} dolu</span>
        </span>
      </header>

      <div className="study-table-plan">
        <div className="study-table-layout" data-sides={allSides ? 'four' : 'two'}>
          <div className="study-table-surface" data-phase={currentPhase}>
            <DeskSupplies />
          </div>

          {(Object.keys(sides) as TableSide[]).map((side) => {
            const numbers = sides[side];
            if (!numbers.length) return null;

            return (
              <ol
                key={side}
                role="list"
                aria-label={sideLabels[side]}
                className="study-table-seats"
                data-side={side}
              >
                {numbers.map((number) => {
                  const state = number === ownSeat ? 'own' : occupied.has(number) ? 'occupied' : 'empty';
                  return (
                    <li key={number} className="study-table-seat" data-state={state} data-seat={number}>
                      <span aria-hidden="true">{number}</span>
                      <span className="study-table-visually-hidden">{number}. sandalye · {seatLabels[state]}</span>
                    </li>
                  );
                })}
              </ol>
            );
          })}
        </div>
      </div>

      <footer className="study-table-footer">
        <span className="study-table-you">
          <span className="study-table-key" data-state="own" aria-hidden="true" />
          <strong>Sen</strong>
          {name && name !== 'Sen' && <span className="study-table-player-name">{name}</span>}
          <span className="study-table-seat-label">{mySeatName}</span>
        </span>
        <span className="study-table-legend">
          <span><i className="study-table-key" data-state="occupied" aria-hidden="true" /> Dolu</span>
          <span><i className="study-table-key" data-state="empty" aria-hidden="true" /> Boş</span>
        </span>
      </footer>
    </Card>
  );
}
