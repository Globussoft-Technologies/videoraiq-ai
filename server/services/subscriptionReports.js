import Admin from '../core/v1/admin/admin.model.js';
import User from '../core/v1/users/users.model.js';
import AttendanceReport from '../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.model.js';
import MeasurementReport from '../core/v2/measurementAutoEmailReport/measurementAutoEmailReport.model.js';
import SolderReport from '../core/v2/solderAutoEmailReport/solderAutoEmailReport.model.js';
import LegacyReport from '../core/v1/autoEmailReport/autoEmailReport.model.js';

async function setReportPause(owner, paused) {
  const members = await User.find({ adminId: owner._id }).select('_id').lean();
  const filter = paused ? {} : { subscriptionPaused: true };
  const results = await Promise.allSettled([
    ...[AttendanceReport, MeasurementReport, SolderReport].map(model => model.updateMany(
      { adminId: owner._id, ...filter }, { $set: { subscriptionPaused: paused } },
    )),
    LegacyReport.updateMany({ ...filter, $or: [
      { adminId: owner._id }, { userId: { $in: members.map(member => member._id) } },
    ] }, { $set: { subscriptionPaused: paused } }),
  ]);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}

// Called under the owner subscription lease. Keep enabled/frequency intact:
// they represent the user's intent, independently of the account's pause.
export const pauseSubscriptionReports = owner => setReportPause(owner, true);
export const resumeSubscriptionReports = owner => setReportPause(owner, false);

export async function assertSubscriptionReportCanSend(model, report) {
  const [paused, owner] = await Promise.all([
    report._id ? model.exists({ _id: report._id, subscriptionPaused: true }) : Promise.resolve(false),
    Admin.findById(report.adminId).select('streamsStopped subscriptionVerifiedUntil subscriptionSnapshot.expiresAt').lean(),
  ]);
  const now = Date.now();
  const verified = owner?.subscriptionVerifiedUntil && +new Date(owner.subscriptionVerifiedUntil) > now;
  const expired = owner?.subscriptionSnapshot?.expiresAt && +new Date(owner.subscriptionSnapshot.expiresAt) <= now;
  if (!owner || paused || (!verified && (owner.streamsStopped || expired))) {
    const error = new Error('Auto email report is paused by subscription expiry');
    error.code = 'SUBSCRIPTION_REPORT_PAUSED';
    throw error;
  }
}
