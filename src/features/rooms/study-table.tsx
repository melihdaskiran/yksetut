import { Armchair, BookOpen, UsersRound } from 'lucide-react';
import { useId } from 'react';
import { Badge } from '@/components/ui/badge';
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
        <Badge className="study-table-capacity" variant="outline">
          <UsersRound size={15} aria-hidden="true" />
          <span aria-label={`${capacity} sandalyenin ${seated} tanesi dolu`}>{seated}/{capacity} dolu</span>
        </Badge>
      </header>

      <div className="study-table-plan">
        <div className="study-table-layout" data-sides={allSides ? 'four' : 'two'}>
          <div className="study-table-surface" data-phase={currentPhase}>
            <BookOpen size={28} strokeWidth={1.4} aria-hidden="true" />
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
