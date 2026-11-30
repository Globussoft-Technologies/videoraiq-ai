import { describe, expect, it } from 'vitest';
import { machineOpsRuntimeText, formatMachineTotalTime } from '../../../client_v2/src/helpers/machineOpsDetection.js';
import { sumMachineStateTime } from '../../services/machineOpsRuntime.js';

describe('Machine time totals within a selected range', () => {
  const at = (minutes, state, fields = {}) => ({ machineId: 'roller', channelId: 'camera-1', nvrId: 'nvr-1', machineState: state, timeOfIncident: new Date(Date.UTC(2026, 10, 29, 0, minutes)), ...fields });
  const start = at(0, 'ON').timeOfIncident;
  const end = at(60, 'ON').timeOfIncident;
  it('sums repeated active and idle intervals through the range end', () => {
    expect(sumMachineStateTime([at(0, 'ON'), at(15, 'OFF'), at(30, 'ON'), at(45, 'OFF')], start, end))
      .toEqual({ activeSeconds: 1800, idleSeconds: 1800, machineCount: 1 });
  });
  it('clips carried-over and ongoing states without double counting repeated events', () => {
    expect(sumMachineStateTime([at(-20, 'ON'), at(-10, 'OFF'), at(15, 'ON'), at(20, 'ON'), at(80, 'OFF')], start, end))
      .toEqual({ activeSeconds: 2700, idleSeconds: 900, machineCount: 1 });
  });
  it('excludes unknown history and sums different machines and cameras separately', () => {
    expect(sumMachineStateTime([at(15, 'OFF'), at(0, 'ON', { machineId: 'cutter' }), at(0, 'ON', { channelId: 'camera-2' })], start, end))
      .toEqual({ activeSeconds: 7200, idleSeconds: 2700, machineCount: 3 });
    expect(sumMachineStateTime([], start, end).machineCount).toBe(0);
    expect(sumMachineStateTime([at(0, 'ON')], end, start).activeSeconds).toBe(0);
  });
  it('formats totals in minutes or hours without wrapping at 24 hours', () => {
    expect(formatMachineTotalTime(900)).toBe('15 mins');
    expect(formatMachineTotalTime(90000)).toBe('25 hrs 0 mins');
    expect(formatMachineTotalTime(null)).toBe('--');
    expect(formatMachineTotalTime(0)).toBe('0 secs');
  });
});

describe('Machine ON duration display shared by list and grid', () => {
  const run = seconds => ({ machineState: 'OFF', onDurationSeconds: seconds, lastOnAt: '2026-11-30T07:30:00Z', timeOfIncident: new Date(Date.parse('2026-11-30T07:30:00Z') + seconds * 1000).toISOString() });
  it('describes a 15 minute run and includes seconds without rounding up', () => {
    expect(machineOpsRuntimeText(run(3600))).toBe('The machine was operational for one hour, from 01:00 PM to 02:00 PM on 30/11/2026, after which it was switched OFF.');
    expect(machineOpsRuntimeText(run(900))).toContain('15 minutes');
    expect(machineOpsRuntimeText(run(59))).toContain('59 seconds');
    expect(machineOpsRuntimeText(run(90061))).toContain('1 day one hour 1 minute 1 second');
    expect(machineOpsRuntimeText(run(90061))).toContain('on 30/11/2026 to');
  });
  it('handles missing history and does not display duration on ON events', () => {
    expect(machineOpsRuntimeText({ machineState: 'OFF', onDurationSeconds: null })).toBe('');
    expect(machineOpsRuntimeText({ machineState: 'OFF', onDurationSeconds: 900 })).toBe('');
    expect(machineOpsRuntimeText({ machineState: 'ON', onDurationSeconds: 900 })).toBe('');
  });
});
