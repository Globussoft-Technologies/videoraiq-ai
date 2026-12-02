export const CASH_MOVEMENT_SETTING = 'cashMovementSettings';
export const CASH_MOVEMENT_INCIDENT = 'cashMovement';

export const CASH_ZONE_ROLE_LABELS = {
  counter: 'Counter',
  cash_drawer: 'Cash Drawer',
  cashier: 'Cashier',
  customer: 'Customer',
};

export function cashActivityLabel(activityType) {
  const text = typeof activityType === 'string' ? activityType.trim().replaceAll('_', ' ') : '';
  return text ? text[0].toUpperCase() + text.slice(1) : '—';
}
