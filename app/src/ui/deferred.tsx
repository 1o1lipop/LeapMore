import { lazy, Suspense, type ComponentType } from 'react';

// Keep the existing navigation host, active controls and all session providers
// mounted while a secondary view loads from the bundled WebView resources.
function Unavailable() {
  return <div className="page" role="alert">
    <p>页面资源未能载入，请重新加载应用。</p>
    <button type="button" className="btn secondary" onClick={() => window.location.reload()}>重新加载</button>
  </div>;
}

export const pageLoading = <p className="loading" role="status">正在载入…</p>;

export function deferred<P extends object>(load: () => Promise<ComponentType<P>>, boundary: 'local' | 'shared' = 'local') {
  const Page = lazy(async () => {
    const View = await load().catch(() => Unavailable);
    return { default: ({ viewProps }: { viewProps: P }) => <View {...viewProps} /> };
  });
  return function Deferred(props: P) {
    const page = <Page viewProps={props} />;
    return boundary === 'shared' ? page : <Suspense fallback={pageLoading}>{page}</Suspense>;
  };
}
