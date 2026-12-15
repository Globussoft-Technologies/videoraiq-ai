import moment from 'moment-timezone';

const intervals = {
  '1m': { unit: 'minute', binSize: 1, minutes: 1 },
  '5m': { unit: 'minute', binSize: 5, minutes: 5 },
  '15m': { unit: 'minute', binSize: 15, minutes: 15 },
  '1h': { unit: 'hour', binSize: 1, minutes: 60 },
  '1d': { unit: 'day', binSize: 1, minutes: 1440 },
  '1w': { unit: 'week', binSize: 1, minutes: 10080, startOfWeek: 'Monday' },
  '1mo': { unit: 'month', binSize: 1, minutes: 40320 },
};

const sumWhen = condition => ({ $sum: { $cond: [condition, 1, 0] } });
const count = '$timeSeries.count';
const timestamp = '$timeSeries.timestamp';

export async function getPersonCountAnalytics({ Incident, Channel, match, timezone, requestedInterval, profile = false }) {
  const { timeOfIncident: selectedRange, ...sampleMatch } = match;
  let range = selectedRange;
  if (!range) {
    const [bounds] = await Incident.aggregate([
      { $match: { ...sampleMatch, 'timeSeries.timestamp': { $type: 'date' } } },
      { $project: { first: { $min: '$timeSeries.timestamp' }, last: { $max: '$timeSeries.timestamp' } } },
      { $group: { _id: null, first: { $min: '$first' }, last: { $max: '$last' } } },
    ]);
    if (bounds?.first instanceof Date && bounds?.last instanceof Date) {
      range = {
        $gte: moment.tz(bounds.first, timezone).startOf('day').toDate(),
        $lte: moment.tz(bounds.last, timezone).endOf('day').toDate(),
      };
    }
  }
  const days = range ? (range.$lte - range.$gte + 1) / 86400000 : 0;
  const defaultInterval = profile ? (days <= 31.05 ? '5m' : '15m')
    : days <= 1.05 ? '5m' : days <= 31.05 ? '1h' : days <= 366.05 ? '1d' : '1w';
  const allowedIntervals = profile ? ['1m', '5m', '15m', '1h']
    : Object.keys(intervals).filter(key => days * 1440 / intervals[key].minutes <= 1500);
  const interval = allowedIntervals.includes(requestedInterval)
    ? requestedInterval
    : allowedIntervals.includes(defaultInterval) ? defaultInterval : allowedIntervals[0] ?? '1mo';
  const { minutes, ...bin } = intervals[interval];
  const localHour = { $hour: { date: timestamp, timezone } };
  const clockMinute = { $add: [{ $multiply: [localHour, 60] }, { $minute: { date: timestamp, timezone } }] };
  const bucketExpression = profile
    ? { $multiply: [{ $floor: { $divide: [clockMinute, minutes] } }, minutes] }
    : { $dateTrunc: { date: timestamp, timezone, ...bin } };
  const inRange = {
    $and: [
      { $gte: ['$$sample.timestamp', range?.$gte] },
      { $lte: ['$$sample.timestamp', range?.$lte] },
      { $isNumber: '$$sample.count' },
      { $gte: ['$$sample.count', 0] },
    ],
  };
  const grouped = range ? Incident.aggregate([
    { $match: { ...sampleMatch, 'timeSeries.timestamp': range } },
    { $project: {
      channelId: { $ifNull: ['$channelId', '$cameraId'] },
      zone: { $ifNull: ['$zone', ''] },
      timeSeries: { $filter: { input: '$timeSeries', as: 'sample', cond: inRange } },
    } },
    { $unwind: '$timeSeries' },
    { $group: {
      _id: {
        camera: '$channelId',
        zone: '$zone',
        bucket: bucketExpression,
        ...(!profile && { day: { $dateToString: { date: timestamp, timezone, format: '%Y-%m-%d' } } }),
        hour: localHour,
      },
      samples: { $sum: 1 },
      sum: { $sum: count },
      peak: { $max: { count, timestamp } },
      zero: sumWhen({ $eq: [count, 0] }),
      low: sumWhen({ $and: [{ $gt: [count, 0] }, { $lte: [count, 2] }] }),
      medium: sumWhen({ $and: [{ $gt: [count, 2] }, { $lte: [count, 5] }] }),
      high: sumWhen({ $and: [{ $gt: [count, 5] }, { $lte: [count, 10] }] }),
      veryHigh: sumWhen({ $gt: [count, 10] }),
    } },
  ]).allowDiskUse(true).cursor({ batchSize: 500 }) : [];

  const distribution = { zero: 0, low: 0, medium: 0, high: 0, veryHigh: 0 };
  const streams = new Map();
  const daysWithReadings = new Set();
  let observations = 0;
  let sum = 0;
  for await (const row of grouped) {
    const { camera, zone, bucket, day, hour } = row._id;
    if (day) daysWithReadings.add(day);
    const id = JSON.stringify([camera, zone]);
    if (!streams.has(id)) streams.set(id, {
      id, cameraId: camera?.toString() ?? null, zone,
      samples: 0, sum: 0, peak: null,
      hours: Array.from({ length: 24 }, () => ({ sum: 0, samples: 0 })),
      buckets: new Map(),
    });
    const stream = streams.get(id);
    const time = profile ? bucket : bucket.getTime();
    if (!stream.buckets.has(time)) stream.buckets.set(time, { time, sum: 0, samples: 0, peak: null });
    const trendBucket = stream.buckets.get(time);
    for (const total of [stream, stream.hours[hour], trendBucket]) {
      total.sum += row.sum;
      total.samples += row.samples;
    }
    for (const total of [stream, trendBucket]) {
      if (!total.peak || row.peak.count > total.peak.count
        || (row.peak.count === total.peak.count && row.peak.timestamp > total.peak.timestamp)) {
        total.peak = row.peak;
      }
    }
    observations += row.samples;
    sum += row.sum;
    for (const key of Object.keys(distribution)) distribution[key] += row[key];
  }
  const cameraIds = [...new Set([...streams.values()].map(stream => stream.cameraId).filter(Boolean))];
  const [events, cameras] = await Promise.all([
    Incident.countDocuments(match),
    Channel.find({ _id: { $in: cameraIds } }).select('name customName').lean(),
  ]);
  const names = new Map(cameras.map(camera => [String(camera._id), camera.customName || camera.name]));
  const series = [...streams.values()].map(stream => ({
    ...stream,
    cameraName: names.get(stream.cameraId) || (stream.cameraId ? `Camera ${stream.cameraId.slice(-6)}` : 'Unknown camera'),
    buckets: [...stream.buckets.values()].sort((a, b) => a.time - b.time),
  })).sort((a, b) => a.cameraName.localeCompare(b.cameraName) || a.zone.localeCompare(b.zone));

  return { events, cameras: cameraIds.length, observations, sum, distribution, series, interval, allowedIntervals, timezone,
    rangeStart: range ? moment.tz(range.$gte, timezone).format('YYYY-MM-DD') : null,
    rangeEnd: range ? moment.tz(range.$lte, timezone).format('YYYY-MM-DD') : null,
    daysWithReadings: [...daysWithReadings].sort() };
}
