import './platform/abortCompatibility';
import 'core-js/es/object/has-own';
import 'core-js/es/array/at';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { ModelProvider } from './features/context';
import { androidWidgetControl } from './platform/widgets';
import { markWidgetTiming } from './platform/widgetTiming';
import './theme.css';
import './app.css';
import './ui/surfaces.css';
import './ui/picker.css';
import './features/appearance/market.css';
import './features/vehicle/home.css';
import './features/vehicle/parking.css';
import './features/vehicle/charge.css';
import './features/records/records.css';
import './features/records/detail.css';
import './features/records/stats.css';
import './features/settings/settings.css';
import './features/account/account.css';
import './features/vehicle/widgets.css';
import { installIosMotion } from './ui/iosMotion';
import './ui/iosMotion.css';

installIosMotion();
// Prevent WKWebView's native long-press link/image drag preview (which shows a
// raw capacitor:// URL instead of letting in-app gestures run).
document.addEventListener('touchstart', event => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const draggable = target.closest('a[href], img, svg');
  if (draggable && draggable.getAttribute('draggable') !== 'false') draggable.setAttribute('draggable', 'false');
}, { capture: true, passive: true });
document.addEventListener('dragstart', event => { event.preventDefault(); }, true);

const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnReconnect: 'always', retry: 1 } } });
const widgetControl = androidWidgetControl();
if (widgetControl) {
  markWidgetTiming('launch', Number(new URLSearchParams(location.search).get('receivedAt')) || undefined);
  document.documentElement.classList.add('widget-control-window');
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}><HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><ModelProvider widgetControl={!!widgetControl}><App widgetControl={widgetControl} /></ModelProvider></HashRouter></QueryClientProvider>,
);
