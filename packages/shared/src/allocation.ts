export interface Applicant {
  id: string;
  preferences: string[];
  accessibility: number;
}

export interface Seat {
  centre_id: string;
  shift: number;
  seat_no: number;
  district: string;
  features: number;
}

// Inputs are ordered by application time/id and centre/shift/seat respectively.
export function allocate(applicants: Applicant[], seats: Seat[]) {
  const groups = new Map<string, { seats: Seat[]; offset: number }>();
  for (const seat of seats) {
    const key = JSON.stringify([seat.district, seat.features]);
    const group = groups.get(key) ?? { seats: [], offset: 0 };
    group.seats.push(seat);
    groups.set(key, group);
  }
  const assignments: Array<Seat & { candidate_id: string }> = [];
  let pending = applicants;
  for (let preference = 0; preference < 3; preference++) {
    const next: Applicant[] = [];
    for (const applicant of pending) {
      let assigned = false;
      // Prefer fewer extra facilities, conserving reserved seats.
      for (const mask of [0, 1, 2, 3]) {
        if ((mask & applicant.accessibility) !== applicant.accessibility || (!applicant.accessibility && mask)) continue;
        const group = groups.get(JSON.stringify([applicant.preferences[preference], mask]));
        const seat = group?.seats[group.offset];
        if (!group || !seat) continue;
        group.offset++;
        assignments.push({ ...seat, candidate_id: applicant.id });
        assigned = true;
        break;
      }
      if (!assigned) next.push(applicant);
    }
    pending = next;
  }
  return { assignments, unassigned: pending.map(applicant => applicant.id) };
}
