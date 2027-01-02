import { Capacitor } from '@capacitor/core';
import { createHashHistory, type Location } from '@remix-run/router';
import { startTransition, useLayoutEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { HashRouter, Router } from 'react-router-dom';
import { tabs } from './pageNavigation';

const tabIndex = (location: Location) => tabs.findIndex(([path]) => path === location.pathname);
const chargeTab = (location: Location) => new URLSearchParams(location.search).get('tab') === 'charges';

function pageMotion(from: Location, to: Location, back: boolean) {
  if (from.pathname === to.pathname) {
    if (from.pathname !== '/records' || chargeTab(from) === chargeTab(to)) return;
    return chargeTab(to) ? 'tab-next' : 'tab-previous';
  }
  // Leave the initial redirects, sign-in and quick actions immediate.
  if ([from, to].some(({ pathname }) => /^\/(?:$|welcome|login|quick-action|widget-action)/.test(pathname))) return;
  const a = tabIndex(from), b = tabIndex(to);
  if (a >= 0 && b >= 0) return a < b ? 'tab-next' : 'tab-previous';
  return back || b >= 0 ? 'back' : 'forward';
}

// Use the same history and location keys as HashRouter. WebView captures the
// outgoing frame before React commits the new one, including on system Back.
// Neither a second live route nor a transform on the scroller is required.
function NativePageRouter({ children }: { children: ReactNode }) {
  const [history] = useState(() => createHashHistory({ v5Compat: true }));
  const [page, setPage] = useState(() => ({ action: history.action, location: history.location }));
  useLayoutEffect(() => {
    const root = document.documentElement;
    const harmony = Capacitor.getPlatform() === 'openharmony';
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let current = history.location;
    let active: Pick<ViewTransition, 'skipTransition'> | undefined;
    let sequence = 0;
    function skip() {
      active?.skipTransition();
      active = undefined;
      delete root.dataset.androidPage;
    }
    const unlisten = history.listen(next => {
      const id = ++sequence;
      skip();
      const back = next.action === 'POP' && (next.delta ?? 0) < 0 ||
        next.action === 'REPLACE' && document.querySelector<HTMLAnchorElement>('.app-screen a[data-page-back]')?.hash ===
          '#' + next.location.pathname + next.location.search;
      const motion = pageMotion(current, next.location, back);
      const commit = () => {
        if (id !== sequence) return;
        current = next.location;
        setPage(next);
      };
      // ArkWeb paints document snapshots above the live tab bar and its fade.
      // Let Screen animate the content in place, below both layers.
      if (!motion || (harmony && motion.startsWith('tab-')) || reduce.matches || document.hidden ||
          document.querySelector('dialog[open], .tab-swipe-active, .swipe-back-previewing')) {
        startTransition(commit);
        return;
      }
      root.dataset.androidPage = motion;
      try {
        const transition = document.startViewTransition(() => flushSync(commit));
        active = transition;
        // Interrupted transitions reject ready, but still deliver their update.
        void transition.ready.catch(() => {});
        const clear = () => {
          if (active === transition) {
            active = undefined;
            delete root.dataset.androidPage;
          }
        };
        void transition.finished.then(clear, clear);
      } catch {
        skip();
        startTransition(commit);
      }
    });
    reduce.addEventListener('change', skip);
    document.addEventListener('visibilitychange', skip);
    return () => {
      sequence++;
      unlisten();
      skip();
      reduce.removeEventListener('change', skip);
      document.removeEventListener('visibilitychange', skip);
    };
  }, [history]);
  return <Router location={page.location} navigationType={page.action} navigator={history}
    future={{ v7_relativeSplatPath: true }}>{children}</Router>;
}

export function AppRouter({ children }: { children: ReactNode }) {
  if (['android', 'openharmony'].includes(Capacitor.getPlatform()) && typeof document.startViewTransition === 'function') {
    return <NativePageRouter>{children}</NativePageRouter>;
  }
  return <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{children}</HashRouter>;
}
