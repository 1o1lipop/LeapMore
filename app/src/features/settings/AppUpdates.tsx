import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { focusManager, useQueryClient } from '@tanstack/react-query';
import { ChildPageLink } from '../../ui/pageNavigation';
import { SettingsPage } from './SettingsPage';
import { deferred } from '../../ui/deferred';
import { readSetting } from '../../data/localDatabase';
import { useSetting } from '../../data/preferences';
import { backupDownloads, checkUpdates, compareBuild, displayRelease, gitcodeRepository, githubRepository, installedPackageUrl, officialWebsite, packageFormats,
  releasePlatform, releaseRepositoryUrl, validReleaseRepository } from '../../data/releases';
import type { ReleaseUpdate } from '../../data/releases';
import { useExternalLink } from './useExternalLink';
import { asset } from '../../ui/components';
import { Icon } from '../../ui/Icon';
import { disclaimer } from '../account/pages';

const LicenseText = deferred(() => import('./LicenseText').then(m => m.LicenseText));

function repository(value: string | undefined, fallback: string) {
  const path = value?.trim() ?? '';
  return validReleaseRepository(path) ? path : fallback;
}
const repositories = {
  github: repository(import.meta.env.VITE_RELEASE_REPOSITORY, githubRepository),
  gitcode: repository(import.meta.env.VITE_GITCODE_RELEASE_REPOSITORY, gitcodeRepository),
};
const githubReleases = releaseRepositoryUrl('github', repositories.github) + '/releases';
const gitcodeMirror = releaseRepositoryUrl('gitcode', repositories.gitcode);
const platform = releasePlatform(Capacitor.getPlatform());
const compareInstalled = (release: ReleaseUpdate, build: number) => compareBuild(release, __LEAPMORE_VERSION__, build);
const [major, minor, patch] = __LEAPMORE_VERSION__.split('.');
const simulatedRelease: ReleaseUpdate = {
  tag: 'v' + major + '.' + minor + '.' + (Number.parseInt(patch, 10) + 1),
  url: githubReleases, source: 'github', prerelease: false,
  pages: { github: githubReleases, gitcode: gitcodeMirror },
  githubNotes: '### 行程记录\n- **新增手动结束**，保存当前行程并继续后台记录。\n- 优化驶入地库后失联时的行程结束判断。\n\n### 交互优化\n- 从记录设置返回时，恢复原来的标签页。',
};
export const aboutPath = '/mine/about';
const UpdateContext = createContext<{
  installedBuild: number;
  manualCheck: () => Promise<ReleaseUpdate | null>;
  notify: boolean; setNotify: (value: boolean) => void;
  availableRelease: ReleaseUpdate | null;
  notice: ReleaseUpdate | null;
  dismiss: () => void;
  skip: (tag: string) => void;
} | null>(null);

export function useUpdateNotifications() {
  return useContext(UpdateContext)!.notify;
}

export function AppUpdateProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [installedBuild, setInstalledBuild] = useState(Number(__LEAPMORE_BUILD__));
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || platform === 'openharmony') return;
    // HarmonyOS versionCode includes a platform-specific offset. Its bundled
    // build is already in the canonical units used by the update feed.
    void App.getInfo().then(info => {
      const build = Number(info.build);
      if (info.version === __LEAPMORE_VERSION__ && Number.isSafeInteger(build) && build > 0) setInstalledBuild(build);
    }).catch(() => { /* Keep the packaged value for hosts without native app info. */ });
  }, []);
  const [skipped, setSkipped] = useSetting('skippedUpdate', '');
  const [availableRelease, setAvailableRelease] = useState<ReleaseUpdate | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const generation = useRef(0);
  const check = useCallback(() => {
    const source = readSetting<string>('updateSource', 'github') === 'gitcode' ? 'gitcode' : 'github';
    return client.fetchQuery({
      queryKey: ['release-check', platform, source], queryFn: () => checkUpdates(source, repositories, platform),
      staleTime: 0, retry: false, networkMode: 'always',
    });
  }, [client]);

  useEffect(() => {
    let active: boolean | undefined;
    function onFocus(focused: boolean) {
      if (focused === active) return;
      active = focused;
      const attempt = ++generation.current;
      if (!focused) return;
      setDismissed(false);
      void check().then(result => {
        if (attempt === generation.current) setAvailableRelease(result);
      }).catch(() => { /* Only manual checks display network errors. */ });
    }
    const unsubscribe = focusManager.subscribe(onFocus);
    onFocus(focusManager.isFocused());
    return () => { generation.current++; unsubscribe(); };
  }, [check]);

  async function manualCheck() {
    const attempt = ++generation.current;
    setDismissed(true);
    const result = await check();
    if (attempt === generation.current) setAvailableRelease(result);
    return result;
  }
  // 自动更新提醒已在本地构建中关闭，仅保留手动检查更新。
  const notice: ReleaseUpdate | null = null;
  return <UpdateContext.Provider value={{ installedBuild, manualCheck, notify: false, setNotify: () => {},
    availableRelease, notice,
    dismiss: () => setDismissed(true),
    skip: tag => setSkipped(tag),
  }}>{children}</UpdateContext.Provider>;
}

function downloadLinks(release: ReleaseUpdate | null, installedBuild: number) {
  const compare = release ? compareInstalled(release, installedBuild) : 0;
  const url = (compare >= 0 ? release?.downloadUrl : undefined) ??
    (release && compare === 0 ? installedPackageUrl(__LEAPMORE_VERSION__, platform, repositories.github) : undefined);
  const tag = compare > 0 ? release!.tag : 'v' + __LEAPMORE_VERSION__;
  return [
    ...(url ? [{ label: '下载 ' + tag + ' · ' + packageFormats[platform], url, file: true }] : []),
    ...(url && release?.backupUrl && release.backupUrl !== url ? [{ label: 'GitHub 下载源', url: release.backupUrl, file: true }] : []),
    { label: 'GitHub 发布页', url: release?.pages.github ?? githubReleases, file: false },
    { label: 'GitCode 镜像仓库', url: gitcodeMirror, file: false },
    { label: '夸克网盘备用下载', url: backupDownloads, file: false },
  ];
}

type Destination = ReturnType<typeof downloadLinks>[number];

function UpdateLink({ link, open }: {
  link: Destination; open: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return <a className="btn update-destination text-link" href={link.url}
    onClick={open} target="_blank" rel="noreferrer"><span>{link.label}</span><Icon name="external" size={15} /></a>;
}

export function AppUpdateNotice() {
  const { notice, dismiss } = useContext(UpdateContext)!;
  return notice ? <AvailableUpdate release={notice} dismiss={dismiss} /> : null;
}

function AvailableUpdate({ release, dismiss }: { release: ReleaseUpdate; dismiss: () => void }) {
  const [available, setAvailable] = useState(false);
  useLayoutEffect(() => {
    const update = () => setAvailable(!document.querySelector('dialog[open]') &&
      !document.activeElement?.matches('input, select, textarea, [contenteditable]'));
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    update();
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, []);
  if (!available) return null;
  return <div className="app-update-notice">
    <span role="status">发现新版本 {displayRelease(release)}</span>
    <ChildPageLink className="link" to={aboutPath} onClick={dismiss}>查看更新</ChildPageLink>
    <button type="button" className="iconbtn" aria-label="稍后提醒" onClick={dismiss}><Icon name="x" size={16} /></button>
  </div>;
}

export function AboutPage({ simulateUpdate }: { simulateUpdate: boolean }) {
  const { installedBuild, availableRelease, dismiss } = useContext(UpdateContext)!;
  const onOpen = useRef(dismiss);
  useEffect(() => onOpen.current(), []);
  const { open, error } = useExternalLink();
  const latest = simulateUpdate ? simulatedRelease : availableRelease;
  const targets = [
    { label: 'LeapMore 官网', url: officialWebsite, file: false },
    ...downloadLinks(latest, installedBuild).filter(link => !link.file),
  ];
  return <SettingsPage title="关于 LeapMore" className="about-sheet">
    <div className="about-brand">
      <img alt="" src={asset('leaplink-icon-simple.png')} width="66" height="66" />
      <div><div className="about-title"><strong>LeapMore</strong><span className="about-badge">非官方版本</span></div>
        <div>当前版本 v{__LEAPMORE_VERSION__} · Build {installedBuild} · {{ android: 'Android', ios: 'iOS', openharmony: 'HarmonyOS' }[platform]}</div>
        {__LEAPMORE_COMMIT__ && <small>提交 {__LEAPMORE_COMMIT__}</small>}</div>
    </div>
    <section className="about-channels" aria-label="官方下载渠道"><h2>官方下载渠道</h2>
      <div className="update-links">{targets.map(link =>
        <UpdateLink key={link.url} link={link} open={open} />)}</div>
    </section>
    {error && <p role="status">{error}</p>}
    <details className="about-license">
      <summary>应用说明与开源许可<Icon name="chevron" size={15} /></summary>
      <p className="tiny muted">{disclaimer}</p><b>GNU GPL v3.0</b>
      <LicenseText />
    </details>
  </SettingsPage>;
}
