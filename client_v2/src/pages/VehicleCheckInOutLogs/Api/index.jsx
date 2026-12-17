import axios from 'axios';
import getAccessToken from '@/utils/getAccessToken';

const HOST = import.meta.env.VITE_BACKEND;

const headers = () => ({
  'Content-Type': 'application/json',
  'x-access-token': getAccessToken(),
});

/**
 * One row per vehicle, not per crossing.
 *
 * The server groups by plate and returns each vehicle at its first check-in,
 * along with `custody` (checked in and not since checked back out) and the
 * per-vehicle counts the row summarises.
 */
export const fetchVehicleCheckInOutLogs = ({
  skip = 0,
  limit = 10,
  startDate,
  endDate,
  nvrIds,
  channelIds,
  severity,
  custody,
  search,
  sortField,
  sortOrder,
  // Export path: returns each vehicle's crossings inline, so the export makes
  // one request instead of one per vehicle.
  includeHistory,
  includeCurrentCustody,
  viewMode,
} = {}) =>
  axios.post(
    `${HOST}/incidents/logs/vehicle-check-in-out`,
    {},
    {
      params: {
        skip,
        limit,
        ...(startDate && { startDate }),
        ...(endDate && { endDate }),
        ...(nvrIds?.length && { nvrIds: nvrIds.join(',') }),
        ...(channelIds?.length && { channelIds: channelIds.join(',') }),
        ...(severity && { severity }),
        // Only sent when actually filtering — omitted means "both".
        ...(custody === 'true' || custody === 'false' ? { custody } : {}),
        ...(search && { search }),
        ...(sortField && { sortField }),
        ...(sortOrder && { sortOrder }),
        ...(includeHistory ? { includeHistory: 'true' } : {}),
        ...(includeCurrentCustody ? { includeCurrentCustody: 'true' } : {}),
        ...(viewMode && { viewMode }),
      },
      headers: headers(),
    },
  );

/**
 * Every crossing for one vehicle — the sub-rows behind an expanded row.
 *
 * Takes the `vehicleKey` from the list rather than a plate, so a row whose
 * plate could not be read expands to its own single event instead of to every
 * other unreadable plate on the page.
 */
export const fetchVehicleCheckInOutHistory = ({ vehicleKey, startDate, endDate } = {}) =>
  axios.post(
    `${HOST}/incidents/logs/vehicle-check-in-out/history`,
    {},
    {
      params: {
        vehicleKey,
        ...(startDate && { startDate }),
        ...(endDate && { endDate }),
      },
      headers: headers(),
    },
  );

export const getNVRs = () =>
  axios.post(`${HOST}/authorizedChannels/getNVRS`, {}, { headers: headers() });

export const manuallyCheckoutVehicles = (vehicles, reason) =>
  axios.post(`${HOST}/incidents/logs/vehicle-check-in-out/manual-checkout`, { vehicles, reason }, { headers: headers() });

export const getChannels = (data) =>
  axios.post(`${HOST}/authorizedChannels/getChannels`, data, { headers: headers() });

/**
 * Distinct plates from the vehicle check-in/out incidents — the option list
 * behind the plate filter. This is its own endpoint, not the Car Logs one:
 * a plate that only ever appeared in a car-model detection must not show here.
 */
export const getVehicleNumbers = ({ search, startDate, endDate, nvrIds, channelIds } = {}) =>
  axios.get(`${HOST}/incidents/logs/vehicle-check-in-out/numbers`, {
    params: {
      ...(search && { search }),
      ...(startDate && { startDate }),
      ...(endDate && { endDate }),
      ...(nvrIds?.length && { nvrIds: nvrIds.join(',') }),
      ...(channelIds?.length && { channelIds: channelIds.join(',') }),
    },
    headers: headers(),
  });
