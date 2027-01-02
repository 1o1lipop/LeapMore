import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useSystemBars } from './platform/useSystemBars';
import { focusManager } from '@tanstack/react-query';
import { Navigate, NavigationType, Route, Routes, UNSAFE_LocationContext, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import type { Location } from 'react-router-dom';
import { BackendConnect } from './features/account/BackendConnect';
import { receiveInvitation } from './data/backend/pairing';
import { VehicleEnergy } from './features/account/VehicleEnergy';
import { Login, Subaccount, VehicleAccess, VehicleList, VehicleName } from './features/account/pages';
import { LocationPage } from './features/vehicle/Location';
import { VehicleSurfaces } from './features/appearance/VehicleSurfaces';
import { useVehicleScene, VehicleVisualProvider } from './features/appearance/VehicleModel';
import { ChargeDetail, DataManagement, RecordsSource, TripDetail } from './features/records/pages';
import { RecordSurfaces } from './features/records/RecordSurfaces';
import { HAConnect } from './features/records/HA';
import { RewardPage } from './features/settings/RewardSheet';
import { AccountProfile } from './features/settings/AccountProfile';
import { AboutPage, AppUpdateNotice, AppUpdateProvider } from './features/settings/AppUpdates';
import { PublishWidget, WidgetAction, WidgetControl, WidgetPreview } from './features/vehicle/Widgets';
import { CommandProvider, useCommandVisibility } from './features/vehicle/commands';
import { PublishQuickControls, QuickAction, QuickControlSettings } from './features/vehicle/QuickControls';
import { VehicleControl } from './features/vehicle/VehicleControl';
import { SentryCheck } from './features/vehicle/useLiveSentry';
import { ControlsProvider } from './features/vehicle/controls';
import { useNavigationModel, useNotice } from './features/context';
import { useSetting } from './data/preferences';
import { IosTabBar, SlidingSelector } from './ui/SlidingSelector';
import { usePageScroll } from './ui/usePageScroll';
import { restorePageScroll, useSavedPageView } from './ui/pageNavigation';
import { usePageLayers } from './ui/usePageLayers';
import { motionDuration, motionEasing } from './ui/iosMotion';
import { tabSwipeRouteKey, useTabSwipe } from './ui/useTabSwipe';
import { Icon } from './ui/Icon';
import { Sheet, SheetButtons, useAndroidBack, useIosEdgeBack } from './ui/components';
import { widgetBridge } from './platform/widgets';
import type { WidgetControlRequest, WidgetLaunch } from './platform/widgets';
import { markWidgetTiming } from './platform/widgetTiming';
import { deferred } from './ui/deferred';
import { useIosRestoreSnapshot } from './ui/iosRestoreSnapshot';
import { hideIosRestoreCover } from './ui/useIosGlassNavigation';

const settings = () => import('./features/settings/pages');
const vehicle = () => import('./features/vehicle/pages');
const AmapSettings = deferred(() => settings().then(m => m.AmapSettings));
const AppAppearance = deferred(() => settings().then(m => m.AppAppearance));
const BackgroundGuide = deferred(() => settings().then(m => m.BackgroundGuide));
const CachePage = deferred(() => settings().then(m => m.CachePage));
const Experiments = deferred(() => settings().then(m => m.Experiments));
const Mine = deferred(() => settings().then(m => m.Mine));
const PrivacyPage = deferred(() => settings().then(m => m.PrivacyPage));
const OperationPin = deferred(() => settings().then(m => m.OperationPin));
const StateIdentitySettings = deferred(() => settings().then(m => m.StateIdentitySettings));
const States = deferred(() => settings().then(m => m.States));
const ChargingPage = deferred(() => vehicle().then(m => m.ChargingPage));
const ClimatePage = deferred(() => vehicle().then(m => m.ClimatePage));
const DrivingLock = deferred(() => vehicle().then(m => m.DrivingLock));
const EnergySurface = deferred(() => import('./features/records/Energy').then(m => m.EnergySurface));
const CabinRemotePage = deferred(() => import('./features/vehicle/ProximityPage').then(m => m.CabinRemotePage));

const tabs = [
  ['/home', '车辆', 'carFill'], ['/records', '记录', 'routeFill'],
  ['/energy', '统计', 'statsFill'], ['/mine', '我的', 'userFill'],
] as const;
const tabLabels = tabs.map(([, label]) => label);
const tabIcons = tabs.map(([, , icon]) => <Icon key={icon} name={icon} size={23} />);
const mineRoutes = ['/mine', '/mine/appearance', '/mine/experiments', '/mine/profile', '/mine/privacy', '/mine/cache', '/mine/about', '/mine/reward', '/amap'];
const watchSize = (callback: () => void) => {
  const list = matchMedia('(max-width: 340px)');
  list.addEventListener('change', callback);
  return () => list.removeEventListener('change', callback);
};
const compactSize = () => matchMedia('(max-width: 340px)').matches;

function NativeLinks() {
  const navigate = useNavigate();
  const latestNavigate = useRef(navigate);
  useLayoutEffect(() => { latestNavigate.current = navigate; }, [navigate]);
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() === 'openharmony') return;
    const listener = NativeApp.addListener('appStateChange', ({ isActive }) => focusManager.setFocused(isActive));
    return () => { focusManager.setFocused(undefined); void listener.then(x => x.remove()).catch(() => {}); };
  }, []);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const polls = Capacitor.getPlatform() === 'ios';
    let active = true;
    let receivedLaunch = false;
    const recent = new Map<string, number>();
    let lastInvitation = '', forgetInvitation = 0;
    const route = (path: string, receivedAt?: number) => {
      receivedLaunch = true;
      if (/^\/(widget|quick)-action\?/.test(path)) markWidgetTiming('launch', receivedAt);
      latestNavigate.current(path);
    };
    const open = (url: string, source: 'event' | 'restore' | 'mailbox', receivedAt?: number) => {
      if (!active || url === lastInvitation) return;
      if (receiveInvitation(url)) {
        lastInvitation = url;
        window.clearTimeout(forgetInvitation);
        forgetInvitation = window.setTimeout(() => { lastInvitation = ''; }, 1200);
        route('/backend');
        return;
      }
      const prefix = 'com.leapmore.app://widget/';
      if (!url.startsWith(prefix)) return;
      // Older Android WebViews expose custom-scheme URLs as opaque paths.
      let intent: URL;
      try { intent = new URL('https://widget/' + url.slice(prefix.length)); } catch { return; }
      const action = intent.searchParams.get('action');
      const now = performance.now();
      for (const [key, at] of recent) if (now - at >= 400) recent.delete(key);
      if (recent.has(url)) return;
      const openRoute = (path: string) => {
        recent.set(url, now);
        route(path, receivedAt);
      };
      if (intent.pathname === '/quick' || intent.pathname === '/configure') {
        const path = intent.pathname === '/quick' ? '/quick-action' : '/quick-controls';
        openRoute(path + intent.search);
        return;
      }
      if (intent.pathname === '/launcher') {
        // iOS getLaunchUrl retains the last URL across WebView reloads.
        const request = intent.searchParams.get('request');
        if (request && /^[\da-f-]{36}$/i.test(request)) {
          if (sessionStorage.getItem('leapmore.launcher.request') === request) return;
          sessionStorage.setItem('leapmore.launcher.request', request);
        }
        if (action === 'climate') openRoute('/climate');
        else if (action === 'walk') {
          recent.set(url, now);
          receivedLaunch = true;
          latestNavigate.current('/location', { state: { walkToCar: true } });
        } else if (action === 'unlock' || action === 'find') openRoute('/widget-action?action=' + action);
        return;
      }
      if (intent.pathname !== '/action') return;
      const control = action && ['lock', 'climate', 'trunk', 'find'].includes(action);
      if (source !== 'mailbox') {
        // getLaunchUrl is a cached value. Only remember allowlisted action
        // names, so a reload cannot replay a consumed URL. Live taps still work.
        const key = 'leapmore.widget.launch.' + (control || action === 'location' ? action : 'open');
        if (source === 'restore' && sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, '1');
      }
      if (action === 'location') openRoute('/location');
      else if (control) openRoute('/widget-action?action=' + action);
      else openRoute('/home');
    };
    let pending: { event: WidgetLaunch; expiresAt: number } | undefined;
    let running = false;
    function deliver({ action, target, invitation, receivedAt }: WidgetLaunch) {
      if (invitation) {
        if (invitation.startsWith('com.leapmore.app://pair#')) open(invitation, 'mailbox');
      } else if (action && target) open('com.leapmore.app://widget/quick?' + new URLSearchParams({ action, target }), 'mailbox', receivedAt);
      else if (action) open('com.leapmore.app://widget/action?action=' + encodeURIComponent(action), 'mailbox', receivedAt);
    }
    const take = () => {
      if (!active || document.hidden || running) return;
      if (pending) {
        const next = pending;
        pending = undefined;
        if (Date.now() < next.expiresAt) { deliver(next.event); return; }
      }
      running = true;
      void widgetBridge.take().then(event => {
        if (!active || !(event.action || event.invitation)) return;
        if (document.hidden) pending = { event, expiresAt: (event.receivedAt ?? Date.now()) + 60_000 };
        else deliver(event);
      }).catch(() => {}).finally(() => { running = false; });
    };
    const listener = NativeApp.addListener('appUrlOpen', event => open(event.url, 'event'));
    // Register the listener before the cold-start fallback. A fresh URL or
    // mailbox route takes priority over a cached launch URL.
    void listener.catch(() => {}).then(() => active ? NativeApp.getLaunchUrl() : undefined).then(event => {
      if (!receivedLaunch && event?.url) open(event.url, 'restore');
    }).catch(() => {});
    const stopFocus = polls ? focusManager.subscribe(focused => { if (focused) take(); }) : undefined;
    const timer = polls ? window.setInterval(take, 1250) : undefined;
    if (polls) {
      document.addEventListener('visibilitychange', take);
      take();
    }
    return () => {
      active = false;
      window.clearTimeout(forgetInvitation);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', take);
      stopFocus?.();
      void listener.then(x => x.remove()).catch(() => {});
    };
  }, []);
  return null;
}

function SessionExpiredPrompt({ account }: { account: 'cloud' | 'ha' }) {
  const navigate = useNavigate();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  const ha = account === 'ha';
  return <Sheet title={ha ? 'Home Assistant 登录已失效' : '零跑账号登录已失效'} close={() => setDismissed(true)}>
    <p className="confirm-desc">{ha ? '重新授权后可以继续同步行程和充电记录。' : '请重新登录零跑账号，继续查看车况和使用车辆控制。'}</p>
    <SheetButtons cancelLabel="稍后" cancel={() => setDismissed(true)} label="重新登录" action={() => {
      setDismissed(true);
      navigate(ha ? '/ha' : '/login', { replace: true });
    }} />
  </Sheet>;
}

function ScreenNotice({ checkUpdates }: { checkUpdates: boolean }) {
  const { toast: message, undoRemoval } = useNotice();
  const { lockPending } = useCommandVisibility();
  const toast = message || (lockPending ? '车门指令已发送，车辆待确认' : '');
  return <>
    {checkUpdates && !toast && <AppUpdateNotice />}
    {toast && <div className={'toast app-toast' + (undoRemoval ? ' undo-toast' : '')} role="status">{toast}
      {undoRemoval && <button type="button" aria-label="撤销删除" onClick={undoRemoval}>撤销</button>}
    </div>}
  </>;
}

function Screen() {
  useIosEdgeBack();
  const m = useNavigationModel();
  const [experimentalGlass, setExperimentalGlass] = useSetting('experimentalLiquidGlass', false);
  const [androidGlass, setAndroidGlass] = useSetting('androidGlassNavigation', false);
  const platform = Capacitor.getPlatform();
  const liquidGlass = (platform === 'android' && androidGlass === true) || (platform === 'web' && experimentalGlass === true);
  const { commandOpen } = useCommandVisibility();
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname;
  const screen = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrollingPage = path === '/records' ? path + location.search : path;
  const savedView = useSavedPageView();
  const restoredTop = savedView?.top;
  const atHome = path === '/home';
  const atAppearance = path === '/appearance';
  const scene = useVehicleScene();
  const dark = m.colorScheme === 'dark';
  const nightSky = scene === 'night' || scene === 'aurora' || (atHome && dark);
  useSystemBars(platform, path, scene, dark, nightSky);
  useIosRestoreSnapshot(path, m.booted && !!m.mode, dark);
  useEffect(() => {
    const dismiss = (window as unknown as { __dismissRestoreCover?: () => void }).__dismissRestoreCover;
    let done = false;
    const loaded = () => {
      const rootEl = document.querySelector('#root');
      if (!rootEl || document.querySelector('p.loading, .boot-loading, .app-loading')) return false;
      return !!rootEl.querySelector('.climate-deck, .page, .home, .charge-deck, .vehicle-surfaces, .energy-surface') &&
        ((rootEl.textContent?.trim().length ?? 0) > 8 || !!rootEl.querySelector('canvas, img, svg'));
    };
    let settle: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      observer.disconnect();
      clearTimeout(timer);
      clearTimeout(settle);
      requestAnimationFrame(() => requestAnimationFrame(() => { dismiss?.(); void hideIosRestoreCover(); }));
    };
    // Hold the snapshot until async readings, the 3D car surface and fonts have
    // actually painted; otherwise dismissing it exposes the bare theme background.
    const maybeFinish = () => {
      if (loaded()) finish();
    };
    const observer = new MutationObserver(maybeFinish);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    const timer = setTimeout(finish, 2400);
    maybeFinish();
    return () => { observer.disconnect(); clearTimeout(timer); clearTimeout(settle); };
  }, [m.booted]);
  const atEnergy = path === '/energy';
  const navigationHidden = usePageScroll(body, scrollingPage, {
    // On iOS, a live `translate` on the scrolling page promotes it to its own
    // compositing layer; WKWebView then desynchronises its right-hand tiles
    // during a vertical drag (half-screen tearing / jitter). Keep rebound
    // pull-to-refresh only on pinned pages and avoid touching translate while
    // plain list pages scroll.
    hideNavigation: path === '/records', rebound: platform !== 'ios' && !atHome && path !== '/location', restoredTop, restoredHidden: savedView?.navigationHidden,
  });
  const compact = useSyncExternalStore(watchSize, compactSize);
  const tab = tabs.findIndex(t => t[0] === path);
  const preview = import.meta.env.DEV && new URLSearchParams(location.search).has('preview') && path === '/widgets';
  const authRoutes = ['/welcome', '/login', '/login/code', '/subaccount', '/ha', '/backend'];
  const navigation = useNavigationType();
  // The SMS step can leave a phone-entry page in browser history. Never
  // mount that form on back/restore once the user has entered a vehicle.
  const staleLogin = navigation === 'POP' && m.booted && m.mode && m.activeId && !m.expired &&
    ['/welcome', '/login', '/login/code', '/subaccount'].includes(path);
  const publicRoutes = [...authRoutes, '/vehicle-access', '/states'];
  const main = m.booted && !m.expired && m.activeId && tab >= 0;
  useAndroidBack(!!main);
  const diagnosticViewer = path === '/states' && new URLSearchParams(location.search).get('check') === '3d';
  const homeKey = m.booted && !m.expired && m.mode && m.activeId ? JSON.stringify([m.mode, m.cloudKey, m.activeId]) : '';
  const hasRecordTabs = m.mileage;
  const snapshotScope = JSON.stringify([homeKey, m.profileScope, m.theme, m.colorScheme, m.themeAccent,
    m.control, m.location, m.media, hasRecordTabs, m.tripScope]);
  const recordTab = new URLSearchParams(location.search).get('tab');
  const onCharges = recordTab === 'charges';
  const atRecords = path === '/records' && recordTab !== 'cost';
  const recordKey = JSON.stringify([homeKey, m.profileScope, m.tripScope, m.source, hasRecordTabs, m.location]);
  const neighbor = (direction: -1 | 1) => {
    if (!main) return;
    if (path === '/records' && hasRecordTabs && (direction === 1 ? !onCharges : onCharges)) {
      return '/records?tab=' + (direction === 1 ? 'charges' : 'trips');
    }
    const next = tabs[tab + direction]?.[0];
    return next === '/records' && direction === -1 && hasRecordTabs ? '/records?tab=charges' : next;
  };
  const tabRoute = tabSwipeRouteKey(path + location.search);
  const previousPage = neighbor(-1), nextPage = neighbor(1);
  const navIndex = (route: string | undefined) => tabs.findIndex(([path]) => path === route?.split('?')[0]);
  const [recordPreview, setRecordPreview] = useState<{ container: HTMLElement; tab: 0 | 1 }>();
  const mountRecordPreview = useCallback((route: string, container: HTMLElement) => {
    if (route !== '/records?tab=trips' && route !== '/records?tab=charges') return;
    setRecordPreview({ container, tab: route === '/records?tab=charges' ? 1 : 0 });
    return () => setRecordPreview(current => current?.container === container ? undefined : current);
  }, []);
  const { recentRecords } = m;
  const tabSwipe = useTabSwipe(body, tabRoute, recentRecords ? snapshotScope + ':recent' : snapshotScope,
    [previousPage, nextPage], next => navigate(next, { replace: true, state: { tabSwipe: true } }),
    [tab, navIndex(previousPage), navIndex(nextPage)],
    path === '/records' && hasRecordTabs ? mountRecordPreview : undefined, !(atRecords && recentRecords));
  const swipeBack = !main;
  const { layers, activeKey } = usePageLayers(location, swipeBack, screen);
  // Each visited route keeps its own live React tree cached under its history
  // key. Non-top layers render that exact element with their own location
  // context, so they stay mounted and never read the top page's route.
  const layerContent = useRef(new Map<string, ReactNode>());
  const expiredAccount = m.mode === 'backend' ? null : m.expired ? 'cloud' :
    m.haExpired ? 'ha' : null;
  const energyKey = homeKey && (m.mode === 'ha' ? JSON.stringify([homeKey, m.haUrl, m.haVin]) : homeKey);
  const [openedEnergy, setOpenedEnergy] = useState('');
  useEffect(() => { if (atEnergy || !energyKey) setOpenedEnergy(energyKey); }, [atEnergy, energyKey]);
  const energyScroll = useRef({ key: '', top: 0 });
  const scrollKey = atEnergy ? energyKey : '';
  const previousTab = useRef(-1);
  useLayoutEffect(() => {
    const from = previousTab.current;
    previousTab.current = main ? tab : -1;
    // A swipe already animates the arriving page. Android re-rasterizes the
    // entire scrolling WebView when its root gains a transient transform, and
    // iOS WebKit can drop the composited page contents (leaving a blank tab
    // until the next scroll) once a whole-view animation ends. Keep native tab
    // switches instantaneous.
    if (platform === 'ios' || platform === 'android' || screen.current?.classList.contains('tab-swipe-active')) return;
    // A swipe already animated the page into place; replaying the tab-entry
    // slide afterwards read as a bounce on every tab change.
    if ((location.state as { tabSwipe?: boolean } | null)?.tabSwipe) return;
    if (!main || from < 0 || from === tab || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const entry = body.current?.animate?.([
      { opacity: .88, transform: `translateX(${tab > from ? (platform === 'ios' ? 12 : 8) : (platform === 'ios' ? -12 : -8)}px)` },
      { opacity: 1, transform: 'translateX(0)' },
    ], { duration: motionDuration(170, 260), easing: motionEasing('cubic-bezier(.23, 1, .32, 1)', 'cubic-bezier(.25, 0, .45, 1)') });
    return () => entry?.cancel();
  }, [main, tab, platform]);
  const focus = useRef(path);
  useLayoutEffect(() => {
    const viewport = body.current;
    if (!viewport) return;
    if (focus.current !== path && !document.activeElement?.closest('.tabbar')) viewport.focus({ preventScroll: true });
    focus.current = path;
    const top = restoredTop ?? (scrollKey && energyScroll.current.key === scrollKey ? energyScroll.current.top : 0);
    const stopRestore = restorePageScroll(viewport, top);
    // iOS WebKit can briefly keep the outgoing page's scroll offset after the
    // new tab's content replaces it, putting the whole page above the viewport.
    // Keep a top-level tab pinned to the top for a moment, unless the user has
    // already started touching or scrolling it.
    if (platform !== 'ios' || top !== 0 || tab < 0) return stopRestore;
    let stopped = false;
    const timers: number[] = [];
    const inputs = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
    const stopPin = () => {
      stopped = true;
      timers.forEach(clearTimeout);
      inputs.forEach(name => viewport.removeEventListener(name, stopPin));
    };
    const pin = () => { if (!stopped && viewport.scrollTop !== 0) viewport.scrollTop = 0; };
    timers.push(window.setTimeout(pin, 80), window.setTimeout(pin, 240), window.setTimeout(pin, 430), window.setTimeout(pin, 620));
    inputs.forEach(name => viewport.addEventListener(name, stopPin, { passive: true }));
    return () => { stopPin(); stopRestore?.(); };
  }, [path, scrollingPage, scrollKey, restoredTop, platform, tab]);
  // Keep the detail map mounted only on the direct return to the same vehicle's home.
  const [openedLocation, setOpenedLocation] = useState('');
  const atLocation = path === '/location';
  useEffect(() => {
    if (atLocation) setOpenedLocation(homeKey);
    else if (!atHome || homeKey !== openedLocation) setOpenedLocation('');
  }, [atHome, atLocation, homeKey, openedLocation]);
  const [openedVehicle, setOpenedVehicle] = useState('');
  const vehicleView = atHome ? 'home' : atAppearance ? 'appearance' : null;
  useEffect(() => {
    if (diagnosticViewer) setOpenedVehicle('');
    else if (vehicleView || !homeKey) setOpenedVehicle(homeKey);
  }, [vehicleView, homeKey, diagnosticViewer]);

  function changeTab(index: number) {
    if (index !== tab) navigate(tabs[index][0], { replace: true });
  }
  const layerRoutes = (loc: Location) => <UNSAFE_LocationContext.Provider value={{ location: loc, navigationType: NavigationType.Pop }}>
    {m.resumeIssue ? <div className="page">
      <h2>上次切换尚未完成</h2>
      <p>暂时无法读取或保存本机授权。请解锁手机，确认可用存储空间后重试。无需重新登录零跑。</p>
      <button type="button" className="btn accent" onClick={m.retryHandoff}>重试恢复连接</button>
    </div> : !m.booted ? <Routes location={loc}>
      <Route path="/trips/:id" element={<TripDetail restoringSession />} />
      <Route path="/charges/:id" element={<ChargeDetail restoringSession />} />
      <Route path="*" element={<p className="loading">正在读取会话…</p>} />
    </Routes> :
    staleLogin ? <Navigate to="/home" replace /> :
    !m.mode && !publicRoutes.includes(loc.pathname) && !preview ? <Navigate to="/welcome" replace /> :
    m.mode === 'backend' && (['/welcome', '/login', '/login/code', '/subaccount'].includes(loc.pathname) ||
      m.expired && ['/vehicles', '/vehicle-access'].includes(loc.pathname)) ? <Navigate to="/backend" replace /> :
    m.expired && ![...authRoutes, '/vehicle-access', '/vehicles', '/states', ...mineRoutes].includes(loc.pathname) ?
      <Navigate to={m.mode === 'backend' ? '/backend' : '/login'} replace /> :
    m.mode && !m.activeId && ![...publicRoutes, '/vehicles', '/states', '/quick-action', '/quick-controls', ...mineRoutes].includes(loc.pathname) ? <Navigate to="/vehicles" replace /> :
    <Routes location={loc}>
      <Route path="/" element={<Navigate to={m.activeId ? '/home' : '/vehicles'} replace />} />
      <Route path="/welcome" element={<Login />} />
      <Route path="/login" element={<Login />}><Route path="code" /></Route>
      <Route path="/subaccount" element={<Subaccount />} />
      <Route path="/vehicles" element={<VehicleList />} />
      <Route path="/vehicle-access" element={<VehicleAccess />} />
      <Route path="/home" element={null} />
      <Route path="/control" element={<VehicleControl />} />
      <Route path="/control/remote" element={<CabinRemotePage />} />
      <Route path="/control/:feature" element={<Navigate to="/control" replace />} />
      <Route path="/climate" element={<ClimatePage key={m.vehicleId} />} />
      <Route path="/charging" element={<ChargingPage key={m.vehicleId} />} />
      <Route path="/location" element={null} />
      <Route path="/appearance" element={null} />
      <Route path="/driving-lock" element={<DrivingLock />} />
      <Route path="/records" element={new URLSearchParams(loc.search).get('tab') === 'cost' ? <Navigate to="/energy?section=cost" replace /> : null} />
      <Route path="/trips/:id" element={<TripDetail />} />
      <Route path="/charges/:id" element={<ChargeDetail />} />
      <Route path="/records-source" element={<RecordsSource />} />
      <Route path="/data-management" element={<DataManagement />} />
      <Route path="/energy" element={null} />
      <Route path="/backend" element={<BackendConnect />} />
      <Route path="/ha" element={m.server ? <Navigate to="/backend" replace /> : <HAConnect />} />
      <Route path="/ha-mapping" element={<Navigate to="/ha" replace />} />
      <Route path="/mine" element={<Mine showBack={!main} />} />
      <Route path="/mine/experiments" element={<Experiments liquidGlass={experimentalGlass} setLiquidGlass={setExperimentalGlass} />} />
      <Route path="/mine/profile" element={<AccountProfile key={m.profileScope} edit />} />
      <Route path="/mine/privacy" element={<PrivacyPage />} />
      <Route path="/mine/cache" element={<CachePage />} />
      <Route path="/mine/about" element={<AboutPage simulateUpdate={m.simulateUpdate} />} />
      <Route path="/mine/reward" element={<RewardPage />} />
      <Route path="/mine/appearance" element={<AppAppearance androidGlass={androidGlass} setAndroidGlass={setAndroidGlass} />} />
      <Route path="/vehicle-manage/energy" element={<VehicleEnergy key={m.vehicleId} />} />
      <Route path="/vehicle-manage/nickname" element={<VehicleName key={m.vehicleId} />} />
      <Route path="/vehicle-manage" element={<VehicleList manage />} />
      <Route path="/operation-pin" element={<OperationPin />} />
      <Route path="/background-guide" element={<BackgroundGuide />} />
      <Route path="/amap" element={<AmapSettings />} />
      <Route path="/states" element={<States />} />
      <Route path="/states/identity" element={<StateIdentitySettings />} />
      <Route path="/widgets/*" element={<WidgetPreview />} />
      <Route path="/quick-controls" element={<QuickControlSettings />} />
      <Route path="/quick-action" element={<QuickAction key={loc.key} />} />
      <Route path="/widget-action" element={<WidgetAction key={loc.key} />} />
      <Route path="*" element={<Navigate to={m.activeId ? '/home' : '/vehicles'} replace />} />
    </Routes>}
  </UNSAFE_LocationContext.Provider>;

  return <div ref={screen} data-route={path.split('/')[1]} data-nav-concealed={navigationHidden || undefined}
    className={'screen app-screen' + (compact ? ' compact' : '') + (path === '/home' ? ' home-screen bg-sky' : '') + (main ? ' with-nav' : '') + (swipeBack ? ' swipe-back-enabled' : '')}>
    {/* The home/appearance surfaces and their live 3D iframe stay mounted here
        for the whole vehicle session. A routed page slides in as an opaque
        layer above this one, like a UINavigationController push: the car is
        never unloaded, hidden or covered by a stale bitmap mid-transition. */}
    <div className="view app-view home-underlay">
      <div className="app-scroll-content">
        {homeKey && !diagnosticViewer && (vehicleView || openedVehicle === homeKey) && <VehicleSurfaces key={'vehicle:' + homeKey} view={vehicleView} nightSky={nightSky} />}
      </div>
    </div>
    {layers.map(layer => {
      const entry = layer.entry;
      const layerPath = entry.location.pathname;
      const layerTab = tabs.findIndex(t => t[0] === layerPath);
      if (layer.active) layerContent.current.set(entry.key, layerRoutes(entry.location));
      return <div key={entry.key} data-entry-key={entry.key} data-active={layer.active ? 'true' : 'false'}
        data-route={layerPath.split('/')[1]}
        className={'view app-view ios-page' + (layer.exiting ? ' ios-page-exiting' : '') +
          (layer.active && layerPath === '/home' ? ' home-screen bg-sky' : '') +
          (main && layerTab >= 0 ? ' with-nav' : '')}
        ref={layer.active ? body : undefined} tabIndex={layer.active ? -1 : undefined}
        {...(layer.active ? tabSwipe : {})}
        onScroll={layer.active && atEnergy ? event => {
          energyScroll.current = { key: energyKey, top: event.currentTarget.scrollTop };
        } : undefined}>
        <div className={'app-scroll-content' + (layer.active && atAppearance ? ' appearance-scroll-content' : layer.active && path === '/climate' ? ' climate-scroll-content' : '')}>
          {layer.active && homeKey && (atLocation || atHome && openedLocation === homeKey) &&
            <LocationPage key={'location:' + homeKey} active={atLocation} />}
          {layerContent.current.get(entry.key)}
          {layer.active && homeKey && <RecordSurfaces key={recordKey} active={atRecords ? onCharges ? 1 : 0 : undefined} preview={recordPreview} />}
          {layer.active && energyKey && (atEnergy || openedEnergy === energyKey) &&
            <EnergySurface key={'energy:' + energyKey} active={atEnergy} scope={recordKey} />}
        </div>
      </div>;
    })}
    <SentryCheck allowed={!!main || (m.booted && path === '/control')} />
    <ScreenNotice checkUpdates={!!main && (atHome || path === '/mine') && !commandOpen && !expiredAccount} />
    {platform === 'ios'
      ? <IosTabBar icons={tabIcons} selected={tab} dark={dark} concealed={navigationHidden || !main} change={changeTab} />
      : main && <SlidingSelector nav liquidGlass={liquidGlass} concealed={navigationHidden} label="主导航" selected={tab} change={changeTab}
          dark={dark} optionLabels={tabLabels} options={tabIcons} />}
    {m.booted && expiredAccount && <SessionExpiredPrompt key={expiredAccount === 'ha' ? 'ha:' + m.haUrl : 'cloud:' + m.profileScope} account={expiredAccount} />}
  </div>;
}
export default function App({ widgetControl }: { widgetControl: WidgetControlRequest | null }) {
  if (widgetControl) return <CommandProvider onClose={widgetBridge.closeControl}><ControlsProvider>
    <WidgetControl request={widgetControl} />
  </ControlsProvider></CommandProvider>;
  return <CommandProvider><ControlsProvider><VehicleVisualProvider><NativeLinks /><PublishWidget /><PublishQuickControls /><AppUpdateProvider><Screen /></AppUpdateProvider></VehicleVisualProvider></ControlsProvider></CommandProvider>;
}
