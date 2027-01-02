import type { ReactNode } from 'react';
import { AppBar } from '../../ui/components';
import { Icon, type IconName } from '../../ui/Icon';

type HeaderProps = {
  title: string; back?: string; sub?: ReactNode; action?: ReactNode;
  /** Older callers supply a parent label. Navigation uses the originating route and back fallback. */
  parent?: string;
};

export function SettingsHeader({ title, back = '/mine', sub, action }: HeaderProps) {
  return <AppBar className="settings-back" title={<h1 className="settings-title">{title}</h1>}
    back={back} returnToOrigin sub={sub} action={action} />;
}

export function SettingsFold({ title, icon, value, children, className = '', foldKey, open, toggle }: {
  title: string; icon: IconName; value: ReactNode; children: ReactNode; className?: string;
  foldKey?: string; open?: boolean; toggle?: () => void;
}) {
  return <details className={'settings-fold ' + className} data-page-fold={foldKey} open={open}>
    <summary className="list-row tap" onClick={toggle && (event => { event.preventDefault(); toggle(); })}>
      <span className="ic"><Icon name={icon} size={19} /></span>
      <span className="t">{title}</span><span className="v">{value}<Icon name="chevrond" size={14} /></span>
    </summary>
    {children}
  </details>;
}

export function SettingsPage({ className = '', children, ...header }: HeaderProps & {
  className?: string; children: ReactNode;
}) {
  return <>
    <SettingsHeader {...header} />
    <div className={'page no-nav settings-detail ' + className}>{children}</div>
  </>;
}
