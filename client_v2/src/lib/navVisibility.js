import { NAV_GROUPS, LOGS_GROUP_LABEL } from '@/layout/nav.config';
import { IS_FLO_MATTRESS } from '@/lib/featureFlags';
import { IS_LICENSING_ENABLED } from '@/helpers/license';
import { hasLiveDemoPlan } from '@/utils/jwt';

export const LOGS_TOUR_KEY = 'logs-records';

export function isModuleAllowed(item, modules) {
  if (!IS_LICENSING_ENABLED) return true;
  if (!item?.moduleKey) return true;
  if (!modules) return false;
  const grants = modules[item.moduleKey] || {};
  return item.modulePageKey
    ? grants[item.modulePageKey] === true
    : Object.values(grants).some((allowed) => allowed === true);
}

// Client-profile visibility is separate from permissions: these pages remain
// routable, but Flo Mattress builds do not advertise them in navigation,
// header search, or the guided tour.
export function isClientNavItemVisible(item) {
  if (!IS_FLO_MATTRESS && item?.requiresFloMattress === true) return false;
  if (IS_FLO_MATTRESS && item?.hideForFloMattress === true) return false;
  if (item?.requiresLiveDemoPlan === true && !hasLiveDemoPlan()) return false;
  return true;
}

export function isClientNavGroupVisible(group) {
  if (!IS_FLO_MATTRESS && group?.requiresFloMattress === true) return false;
  return !(IS_FLO_MATTRESS && group?.hideForFloMattress === true);
}

/**
 * The rules that decide whether a sidebar nav item is shown at all.
 *
 * These used to live inside Sidebar.jsx. They moved here because the guided
 * tour has to answer exactly the same question: a tour step pointing at a nav
 * item the current role can't see would spotlight nothing, and a tour that
 * carried its own copy of the rules would drift from the sidebar the first time
 * either changed. One definition, two consumers.
 */

// Same rule as V1's Header.jsx navLinks.filter(): while permissions haven't
// loaded yet (empty object) show everything, so the sidebar doesn't flash
// empty on first render; once loaded, an item with a permissionKey needs
// permissions[key]?.view === true to appear at all — hidden, not disabled.
export function isItemVisible(item, permissions) {
  if (!item.permissionKey) return true;
  if (item.moduleKey === 'mattressMeasurement' && item.modulePageKey) {
    const grant = permissions?.[item.permissionKey];
    return (item.permissionSubKey ? grant?.[item.permissionSubKey] : grant)?.view === true;
  }
  if (!permissions || Object.keys(permissions).length === 0) return true;
  if (item.permissionSubKey) {
    const module = permissions?.[item.permissionKey];
    if (item.permissionSubKey === 'movementLogs') {
      return (module?.movementLogs?.view ?? module?.global?.view ?? module?.view) === true;
    }
    if (module?.[item.permissionSubKey]?.view === true) return true;
    if (module?.global?.view === true) return true;
    if (module?.view === true) return true;
    return false;
  }
  return permissions?.[item.permissionKey]?.view === true;
}

/**
 * Log & record pages follow GET /logs-configuration, which already accounts for
 * the admin's own preference, auto-enable, and the detection licence.
 *
 * Fails open, and for the same reason as the permission filter above: while the
 * config is loading — or if the request failed — show the item. Hiding pages
 * first and revealing them later reads as the sidebar losing them, and a failed
 * fetch must never strip a client of navigation they are entitled to.
 */
export function isItemLogEnabled(item, logsConfig) {
  if (!item.logsConfigKey) return true;
  if (item.logsConfigKey === 'theftLogs') return (logsConfig?.theftLogs ?? logsConfig?.movementLogs) === true;
  if (item.logsConfigKey === 'movementLogs') return logsConfig?.movementLogs === true;
  if (!logsConfig) return true;
  return logsConfig[item.logsConfigKey] !== false;
}

/**
 * Every nav item this user can actually reach, flattened across groups and in
 * sidebar order, each tagged with the group it came from.
 *
 * `hidden` groups are dropped here as well — they are excluded from the sidebar
 * render, so a tour must not walk the user into them either.
 *
 * Note this deliberately ignores the user's custom LOGS & RECORDS ordering
 * (Settings ▸ Log Order): that is a personal display preference, whereas the
 * onboarding tour reads better in the shipped, curated order — Command Center
 * before the logs that feed it.
 */
export function visibleNavItems(permissions, logsConfig, modules) {
  return NAV_GROUPS
    .filter((group) => !group.hidden && isClientNavGroupVisible(group))
    .flatMap((group) => {
    const items = group.items.flatMap((item) => {
      if (!isClientNavItemVisible(item)
        || !isModuleAllowed(item, modules)
        || !isItemVisible(item, permissions)
        || !isItemLogEnabled(item, logsConfig)) return [];

      if (!item.children?.length) return [{ ...item, group: group.label }];
      const children = item.children.filter((child) => (
        isClientNavItemVisible(child)
        && isModuleAllowed(child, modules)
        && isItemVisible(child, permissions)
        && isItemLogEnabled(child, logsConfig)
      ));
      if (!children.length) return [];
      return [{ ...item, path: children[0].path, children, group: group.label }];
    });

    if (group.label !== LOGS_GROUP_LABEL) return items;
    if (!items.length) return [];
    return [
      {
        key: LOGS_TOUR_KEY,
        label: 'Logs & Records',
        path: 'dashboard',
        group: LOGS_GROUP_LABEL,
      },
    ];
    });
}

export { LOGS_GROUP_LABEL };
