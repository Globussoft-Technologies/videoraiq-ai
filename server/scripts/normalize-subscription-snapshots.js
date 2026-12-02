// Run against the intended deployment configuration:
// NODE_ENV=onprem node scripts/normalize-subscription-snapshots.js
// Only normalizes existing snapshots; does not grant access or resume streams.
import mongoose from 'mongoose';
import config from 'config';
import Admin from '../core/v1/admin/admin.model.js';
import { subscriptionSnapshotUpdate } from '../services/subscriptionSnapshot.js';

try {
  await mongoose.connect(config.get('mongodb_uri'));
  let count = 0;
  const cursor = Admin.find({ subscriptionSnapshot: { $type: 'object' } })
    .select('subscriptionSnapshot').lean().cursor();
  for await (const admin of cursor) {
    const previous = admin.subscriptionSnapshot || {};
    const update = subscriptionSnapshotUpdate(previous.subscriptions, { previous, now: previous.syncedAt ?? null });
    // Do not overwrite a concurrent login or background refresh.
    const result = await Admin.updateOne({ _id: admin._id, subscriptionSnapshot: previous }, { $set: update });
    count += result.modifiedCount;
  }
  console.log(`Normalized ${count} subscription snapshots.`);
} finally {
  await mongoose.disconnect();
}
