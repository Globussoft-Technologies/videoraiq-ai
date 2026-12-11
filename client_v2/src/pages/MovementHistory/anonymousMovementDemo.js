// Development fixtures with the same shape as the anonymous movement API.
const cameras = [
  { cameraId: 'demo-entrance', cameraName: 'Main Entrance' },
  { cameraId: 'demo-reception', cameraName: 'Reception' },
  { cameraId: 'demo-floor', cameraName: 'Store Floor' },
];

function demoPeople(date) {
  return [
    [[0, '09:12:10', '09:12:34'], [1, '09:14:05', '09:15:10'], [2, '09:17:00', '09:18:20']],
    [[0, '10:25:00', '10:25:40'], [2, '10:28:10', '10:30:00']],
    [[1, '11:04:20', '11:06:45']],
  ].map((journey, index) => {
    const personId = `${date}-demo-${index + 1}`;
    const personLabel = `Demo person ${index + 1}`;
    const visits = journey.map(([camera, start, end], step) => ({
      ...cameras[camera],
      visitId: `${personId}-${step}`,
      personLabel,
      nvrName: 'Demo NVR',
      start: `${date}T${start}+05:30`,
      end: `${date}T${end}+05:30`,
      status: 'closed',
      cameFromCameraName: step ? cameras[journey[step - 1][0]].cameraName : null,
    }));
    return { personId, personLabel, visits };
  });
}

export function getDemoPersonVisits({ date, personId, cameraId, live }) {
  const person = demoPeople(date).find(entry => entry.personId === personId);
  const visits = live ? [] : (person?.visits || []).filter(visit => !cameraId || visit.cameraId === cameraId);
  return { personLabel: person?.personLabel, visits };
}

export function getDemoPeople({ date, cameraId, live, skip, limit }) {
  const people = demoPeople(date).flatMap(person => {
    const { visits } = getDemoPersonVisits({ date, personId: person.personId, cameraId, live });
    return visits.length ? [{
      personId: person.personId,
      personLabel: person.personLabel,
      lastSeen: visits.at(-1).end,
      cameraCount: new Set(visits.map(visit => visit.cameraId)).size,
    }] : [];
  });
  return { cameras, total: people.length, people: people.slice(skip, skip + limit) };
}
