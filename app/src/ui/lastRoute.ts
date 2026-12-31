const STORAGE_KEY = 'leapmore.lastRoute';

// Pages worth reopening after the process was killed. Account/引导/配对页面、
// 临时动作页和依赖具体记录 id 的详情页都不在其中。
const RESTORABLE = [
  '/home', '/records', '/energy', '/mine',
  '/mine/appearance', '/mine/experiments', '/mine/profile', '/mine/privacy', '/mine/cache',
  '/mine/about', '/mine/reward', '/amap',
  '/climate', '/charging', '/location', '/appearance', '/control', '/control/remote',
  '/driving-lock', '/records-source', '/data-management',
  '/vehicles', '/vehicle-manage', '/vehicle-manage/energy', '/vehicle-manage/nickname',
  '/operation-pin', '/background-guide', '/quick-controls', '/widgets',
];

export function isRestorableRoute(route: string): boolean {
  if (typeof route !== 'string' || !route.startsWith('/') || route.startsWith('//')) return false;
  const path = route.split(/[?#]/)[0];
  return RESTORABLE.some(allowed => path === allowed || path.startsWith(allowed + '/'));
}

/** Remember the page the user is actually looking at, so a cold start can reopen it. */
export function saveLastRoute(route: string): void {
  if (typeof localStorage === 'undefined' || !isRestorableRoute(route)) return;
  try { localStorage.setItem(STORAGE_KEY, route); } catch { /* storage full or unavailable */ }
}

/** An explicit hash (deep link) always wins over the remembered page. */
export function resolveRestoreRoute(hash: string, lastRoute: string | undefined): string | undefined {
  const clean = hash.replace(/^#/, '');
  if (clean && clean !== '/') return undefined;
  return lastRoute && isRestorableRoute(lastRoute) ? lastRoute : undefined;
}

/**
 * Called before the router mounts. Reopens the last page (instead of falling
 * back to the home tab) and drops the restore snapshot when its page no longer
 * matches, so a cover never shows one page and then swaps to another.
 */
export function restoreLastRoute(): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  let stored: string | undefined;
  try { stored = localStorage.getItem(STORAGE_KEY) ?? undefined; } catch { return; }
  const snapshot = (window as unknown as { __restoreSnapshot?: { route?: string } }).__restoreSnapshot;
  // Older builds only stored the snapshot route; reuse it when no last route exists yet.
  const remembered = stored ?? (snapshot?.route && isRestorableRoute(snapshot.route) ? snapshot.route : undefined);
  const route = resolveRestoreRoute(window.location.hash, remembered);
  if (route) {
    try {
      window.history.replaceState(window.history.state, '', '#' + route);
    } catch {
      window.location.hash = route;
    }
  }
  if (snapshot?.route) {
    const current = window.location.hash.replace(/^#/, '').split(/[?#]/)[0] || '/';
    if (current !== snapshot.route) {
      (window as unknown as { __dismissRestoreCover?: () => void }).__dismissRestoreCover?.();
    }
  }
}
