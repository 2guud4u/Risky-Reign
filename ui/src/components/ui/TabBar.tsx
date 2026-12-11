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
}

/** Underline tab strip — the tab rows in the info, editor and customize
 * screens. One line, never wrapping: extra tabs scroll sideways. One seam so
 * "what tabs look like" can't drift again. */
function TabBar<K extends string>({ tabs, active, onChange, className = '' }: TabBarProps<K>) {
  return (
    <div role="tablist" className={`flex gap-1 overflow-x-auto [scrollbar-width:thin] border-b border-ink-faint/30 ${className}`}>
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={active === t.key}
          onClick={() => onChange(t.key)}
          className={`shrink-0 whitespace-nowrap px-2.5 py-2 text-md font-semibold border-b-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            active === t.key
              ? 'border-gold text-ink'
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
