export const CASH_MOVEMENT_SETTING = 'cashMovementSettings';
export const CASH_MOVEMENT_INCIDENT = 'cashMovement';
export const CASH_ZONE_ROLES = ['counter', 'cash_drawer', 'cashier', 'customer'];

export function cashZoneRoleFilter(role) {
  if (role === undefined || role === '') return {};
  return CASH_ZONE_ROLES.includes(role) ? { incidentType: CASH_MOVEMENT_INCIDENT, zoneRole: role } : null;
}
