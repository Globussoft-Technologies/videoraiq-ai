import axios from 'axios';
import getAccessToken from '@/utils/getAccessToken';

const HOST = import.meta.env.VITE_BACKEND;

const jsonHeaders = () => ({
  Accept: 'application/json',
  'Content-Type': 'application/json',
  'x-access-token': getAccessToken(),
});

/**
 * Paginated desk-absence charts or image events. Filters live in the POST body:
 * nvrIds/channelIds are comma-separated strings; zoneNames is an array.
 * Response: res.data.body.data => { data: [...records], totalCount }.
 */
export const getDeskAbsenceLogs = async ({
  skip,
  limit,
  startDate,
  endDate,
  nvrIds,
  channelIds,
  zoneNames,
  granularity,
  mode,
  sortField,
  sortOrder,
  personPresent,
  search,
}, { signal, timeout } = {}) => {
  const body = {
    skip,
    limit,
    mode,
    sortField,
    sortOrder,
    ...(typeof personPresent === 'boolean' && { personPresent }),
    ...(search && { search }),
    ...(startDate && { startDate }),
    ...(endDate && { endDate }),
    ...(granularity && { granularity }),
    ...(Array.isArray(nvrIds) && nvrIds.length > 0 && { nvrIds: nvrIds.join(',') }),
    ...(Array.isArray(channelIds) &&
      channelIds.length > 0 && { channelIds: channelIds.join(',') }),
    ...(Array.isArray(zoneNames) && zoneNames.length > 0 && { zoneNames }),
  };
  return axios.post(`${HOST}/incidents/logs/desk-absence`, body, {
    headers: jsonHeaders(),
    signal,
    timeout,
  });
};

/** Zone-name options for the zone filter. */
export const getZoneNames = async () => {
  return axios.get(`${HOST}/incidents/logs/desk-absence/filter/zone-names`, {
    headers: {
      Accept: 'application/json',
      'x-access-token': getAccessToken(),
    },
  });
};

/** Authorized NVRs for the filter dropdown. */
export const getNVRs = async () => {
  return axios.post(
    `${HOST}/authorizedChannels/getNVRS`,
    {},
    { headers: jsonHeaders() }
  );
};

/** Channels/cameras for the selected NVRs. */
export const getchannels = async (data) => {
  return axios.post(`${HOST}/authorizedChannels/getChannels`, data, {
    headers: jsonHeaders(),
  });
};
