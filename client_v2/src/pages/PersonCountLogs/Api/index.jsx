import axios from 'axios';
import getAccessToken from '@/utils/getAccessToken';

const HOST = import.meta.env.VITE_BACKEND;

export const fetchPersonCountAnalytics = async ({ startDate, endDate, nvrIds, channelIds, interval, trendProfile, signal }) => {
  const token = getAccessToken();
  const response = await axios.get(`${HOST}/incidents/logs/person-count`, {
    params: {
      analytics: true,
      ...(startDate && { startDate }),
      ...(endDate && { endDate }),
      interval,
      ...(trendProfile && { trendProfile: true }),
      ...(nvrIds?.length && { nvrIds: nvrIds.join(',') }),
      ...(channelIds?.length && { channelIds: channelIds.join(',') }),
    },
    headers: {
      Accept: 'application/json',
      'x-access-token': token,
    },
    signal,
  });
  const analytics = response.data?.body?.data;
  if (!Array.isArray(analytics?.series)) throw new Error('No person count analytics response');
  return analytics;
};

export const fetchPersonCountLogs = async ({ skip, limit, startDate, endDate, nvrIds, channelIds, signal, sortField }) => {
  const token = getAccessToken();
  return axios.get(`${HOST}/incidents/logs/person-count`, {
    signal,
    params: {
      skip,
      limit,
      sortField,
      ...(startDate && { startDate }),
      ...(endDate && { endDate }),
      ...(nvrIds?.length && { nvrIds: nvrIds.join(',') }),
      ...(channelIds?.length && { channelIds: channelIds.join(',') }),
    },
    headers: {
      Accept: 'application/json',
      'x-access-token': token,
    },
  });
};
