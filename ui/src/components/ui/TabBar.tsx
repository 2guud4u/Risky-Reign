import React from 'react';

export interface TabItem<K extends string = string> {
  key: K;
  label: React.ReactNode;
  disabled?: boolean;
}

interface TabBarProps<K extends string = string> {
  tabs: TabItem<K>[];
  active: K;
  onChange: (key: K) => void;
  className?: string;
  /** `night` for the Customize Game starry backdrop: white-on-navy tabs. */
  surface?: 'default' | 'night';
  /** Stable id prefix so panels can link via aria-labelledby/aria-controls. */
  idPrefix?: string;
}

/** Underline tab strip — the tab rows in the info, editor and customize
 * screens. One line, never wrapping: extra tabs scroll sideways. One seam so
 * "what tabs look like" can't drift again. */
function TabBar<K extends string>({ tabs, active, onChange, className = '', surface = 'default', idPrefix = 'tab' }: TabBarProps<K>) {
  const night = surface === 'night';
  return (
    <div role="tablist" aria-label={idPrefix === 'tab' ? undefined : idPrefix} className={`flex gap-1 overflow-x-auto [scrollbar-width:thin] border-b ${night ? 'border-white/20' : 'border-ink-faint/30'} ${className}`}>
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          id={`${idPrefix}-${t.key}`}
          aria-controls={`${idPrefix}-panel-${t.key}`}
          aria-selected={active === t.key}
          onClick={() => onChange(t.key)}
          className={`shrink-0 whitespace-nowrap px-2.5 py-2 text-md font-semibold border-b-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            active === t.key
              ? night
                ? 'border-gold text-white'
                : 'border-gold text-ink'
              : night
                ? 'border-transparent text-white/70 hover:text-white'
                : 'border-transparent text-ink-soft hover:text-ink'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export default TabBar;
