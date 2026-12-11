const machineKey = row => JSON.stringify([String(row.nvrId), String(row.channelId), row.machineId]);

// Unknown history before the first event is excluded, never assumed idle.
export function sumMachineStateTime(events, start, end) {
  const startMs = +new Date(start);
  const endMs = +new Date(end);
  const totals = { activeSeconds: 0, idleSeconds: 0, machineCount: 0 };
  if (!(endMs > startMs)) return totals;
  const machines = new Map();
  for (const event of events) {
    if (!event.machineId || !['ON', 'OFF'].includes(event.machineState)) continue;
    const time = +new Date(event.timeOfIncident);
    if (!Number.isFinite(time) || time >= endMs) continue;
    const key = machineKey(event);
    if (!machines.has(key)) machines.set(key, []);
    machines.get(key).push(event);
  }
  for (const rows of machines.values()) {
    rows.sort((a, b) => +new Date(a.timeOfIncident) - +new Date(b.timeOfIncident) || String(a._id).localeCompare(String(b._id)));
    let state;
    let cursor = startMs;
    for (const row of rows) {
      const time = +new Date(row.timeOfIncident);
      if (time <= startMs) { state = row.machineState; continue; }
      if (state) totals[state === 'ON' ? 'activeSeconds' : 'idleSeconds'] += (time - cursor) / 1000;
      cursor = time;
      state = row.machineState;
    }
    if (state) {
      totals[state === 'ON' ? 'activeSeconds' : 'idleSeconds'] += (endMs - cursor) / 1000;
      totals.machineCount++;
    }
  }
  return totals;
}

export async function getMachineStateTimeTotals(Incident, scope, start, end) {
  if (!(+end > +start)) return { activeSeconds: 0, idleSeconds: 0, machineCount: 0 };
  const fields = { nvrId: 1, channelId: 1, machineId: 1, machineState: 1, timeOfIncident: 1 };
  const [previous, events] = await Promise.all([
    Incident.aggregate([
      { $match: { ...scope, incidentType: 'machineOpsDetection', timeOfIncident: { $lt: start } } },
      { $sort: { timeOfIncident: -1, _id: -1 } },
      { $group: { _id: { nvrId: '$nvrId', channelId: '$channelId', machineId: '$machineId' }, event: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$event' } },
      { $project: fields },
    ]),
    Incident.aggregate([
      { $match: { ...scope, incidentType: 'machineOpsDetection', timeOfIncident: { $gte: start, $lt: end } } },
      { $project: fields },
    ]),
  ]);
  return sumMachineStateTime([...previous, ...events], start, end);
}

// Look beyond the visible page/date filters, but never across tenants or cameras.
export async function attachMachineOpsRuntime(Incident, logs) {
  const offLogs = logs.filter(row => row.incidentType === 'machineOpsDetection' && row.machineState === 'OFF');
  if (!offLogs.length) return;
  const matches = await Incident.aggregate([
    { $match: { _id: { $in: offLogs.map(row => row._id) } } },
    { $lookup: {
      from: Incident.collection.name,
      let: { userId: '$userId', nvrId: '$nvrId', channelId: '$channelId', machineId: '$machineId', time: '$timeOfIncident' },
      pipeline: [
        { $match: { incidentType: 'machineOpsDetection', $expr: { $and: [
          { $eq: ['$userId', '$$userId'] },
          { $eq: ['$nvrId', '$$nvrId'] },
          { $eq: ['$channelId', '$$channelId'] },
          { $eq: ['$machineId', '$$machineId'] },
          { $lt: ['$timeOfIncident', '$$time'] },
        ] } } },
        { $sort: { timeOfIncident: -1, _id: -1 } },
        { $limit: 1 },
        { $project: { machineState: 1, timeOfIncident: 1 } },
      ],
      as: 'previousEvents',
    } },
    { $project: { previous: { $arrayElemAt: ['$previousEvents', 0] } } },
  ]);
  const previousById = new Map(matches.map(row => [String(row._id), row.previous]));
  for (const row of offLogs) {
    const previous = previousById.get(String(row._id));
    const elapsed = new Date(row.timeOfIncident) - new Date(previous?.timeOfIncident);
    const valid = Boolean(row.machineId && previous?.machineState === 'ON' && Number.isFinite(elapsed) && elapsed > 0);
    row.lastOnAt = valid ? previous.timeOfIncident : null;
    row.onDurationSeconds = valid ? elapsed / 1000 : null;
  }
}
