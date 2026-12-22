import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { RESOURCES, effectiveCannonsEnabled } from 'common';
import Modal from '../ui/Modal';
import TabBar from '../ui/TabBar';
import Button from '../ui/Button';
import GameIcon from '../ui/GameIcon';
import { fieldClass } from '../ui/field';
import { useGameState } from '../../contexts/GameContext';
import { RESOURCE_ICONS } from '../../utils/resourceIcons';
import {
  INFO_TABS,
  InfoEntry,
  InfoTab,
  InfoValue,
  buildInfoEntries,
  priceWords,
  searchEntries,
} from './infoContent';

/** `**bold**` spans inside rule text. */
const Rich: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split('**').map((part, i) =>
      i % 2 === 1 ? (
        <strong key={i} className="font-semibold text-ink">
          {part}
        </strong>
      ) : (
        part
      ),
    )}
  </>
);

const chipClass =
  'inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-sm bg-canvas-sunken border border-ink-faint/40 text-sm font-semibold text-ink';

const ResourceChip: React.FC<{ resource: (typeof RESOURCES)[number]; amount: number }> = ({ resource, amount }) => (
  <span className={chipClass}>
    {amount} <GameIcon name={RESOURCE_ICONS[resource]} size={14} />
  </span>
);

/** The figure on an entry's right edge: a cost, a VP award or a deck count. */
const ValueView: React.FC<{ value: InfoValue }> = ({ value }) => {
  switch (value.kind) {
    case 'price':
      return (
        <span role="img" aria-label={priceWords(value.price)} className="flex flex-wrap justify-end gap-1">
          {RESOURCES.filter((k) => value.price[k] > 0).map((k) => (
            <ResourceChip key={k} resource={k} amount={value.price[k]} />
          ))}
        </span>
      );
    case 'oneOf':
      return (
        <span className="flex flex-wrap items-center justify-end gap-1 text-sm text-ink-soft">
          {value.resources.map((k, i) => (
            <React.Fragment key={k}>
              {i > 0 && 'or'}
              <ResourceChip resource={k} amount={value.amount} />
            </React.Fragment>
          ))}
        </span>
      );
    case 'vp':
      return (
        <span className="shrink-0 px-2 py-0.5 rounded-sm bg-gold-pale border border-gold text-sm font-bold text-ink">
          +{value.vp} VP
        </span>
      );
    case 'copies':
      return <span className="shrink-0 text-sm font-semibold text-ink-soft">×{value.count}</span>;
  }
};

const EntryView: React.FC<{ entry: InfoEntry; headingLevel: 'h3' | 'h4'; topic?: string }> = ({
  entry,
  headingLevel: Heading,
  topic,
}) => (
  <li className="px-4 py-3">
    <div className="flex items-start justify-between gap-3">
      <Heading className="m-0 flex items-center gap-2 text-base font-bold text-ink">
        <GameIcon name={entry.icon} size={18} />
        {entry.name}
        {topic && <span className="text-xs font-normal text-ink-soft">{topic}</span>}
      </Heading>
      {entry.value && <ValueView value={entry.value} />}
    </div>
    {entry.rule && (
      <p className={`m-0 mt-1 ${entry.bullets ? 'text-md font-semibold text-ink' : 'text-sm text-ink-soft'}`}>
        <Rich text={entry.rule} />
      </p>
    )}
    {entry.bullets && (
      <ul className="m-0 mt-2 pl-4 list-disc marker:text-ink-faint text-sm text-ink-soft flex flex-col gap-1.5">
        {entry.bullets.map((b) => (
          <li key={b}>
            <Rich text={b} />
          </li>
        ))}
      </ul>
    )}
  </li>
);

/** Entries of one tab, under their group headings when they have any. */
const TabContent: React.FC<{ entries: InfoEntry[] }> = ({ entries }) => {
  const groups: { name?: string; entries: InfoEntry[] }[] = [];
  for (const e of entries) {
    const last = groups[groups.length - 1];
    if (last && last.name === e.group) last.entries.push(e);
    else groups.push({ name: e.group, entries: [e] });
  }
  return (
    <>
      {groups.map((g) => (
        <section key={g.name ?? 'all'} className="border-t border-ink-faint/30 first:border-t-0">
          {g.name && <h3 className="m-0 px-4 pt-4 pb-0.5 text-sm font-bold text-ink-soft">{g.name}</h3>}
          <ul className="m-0 p-0 list-none divide-y divide-ink-faint/20">
            {g.entries.map((e) => (
              <EntryView key={e.id} entry={e} headingLevel={g.name ? 'h4' : 'h3'} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
};

const SearchResults: React.FC<{ results: InfoEntry[]; query: string; onClear: () => void }> = ({
  results,
  query,
  onClear,
}) => {
  if (results.length === 0) {
    return (
      <div className="px-4 py-8 flex flex-col items-center gap-2 text-center">
        <p className="m-0 text-md font-semibold text-ink">Nothing matches “{query.trim()}”.</p>
        <p className="m-0 text-sm text-ink-soft">Try a piece, a resource or a phase: “cannon”, “port”, “7”.</p>
        <Button variant="secondary" size="sm" onClick={onClear}>
          Clear search
        </Button>
      </div>
    );
  }
  return (
    <ul className="m-0 p-0 list-none divide-y divide-ink-faint/20">
      {results.map((e) => (
        <EntryView
          key={e.id}
          entry={e}
          headingLevel="h3"
          topic={[INFO_TABS.find((t) => t.key === e.tab)?.label, e.group].filter(Boolean).join(' · ')}
        />
      ))}
    </ul>
  );
};

interface InfoBodyProps {
  entries: InfoEntry[];
  tab: InfoTab;
  onTab: (tab: InfoTab) => void;
  onClose: () => void;
}

/** Mounted only while the modal is open, so the search starts empty each time. */
const InfoBody: React.FC<InfoBodyProps> = ({ entries, tab, onTab, onClose }) => {
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searching = query.trim() !== '';
  const results = useMemo(() => (searching ? searchEntries(entries, query) : []), [entries, query, searching]);
  const tabEntries = useMemo(() => entries.filter((e) => e.tab === tab), [entries, tab]);

  // Escape clears the search first, then closes. Capture + stopImmediatePropagation
  // keeps the board's own Escape handler from also clearing the map selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      if (query) {
        setQuery('');
        inputRef.current?.focus();
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [query, onClose]);

  // A mouse user lands in the search box. Touch users don't: the keyboard would cover the content.
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
  }, []);

  // The modal body scrolls, not this component, so a new tab or query starts at the top.
  useEffect(() => {
    if (rootRef.current?.parentElement) rootRef.current.parentElement.scrollTop = 0;
  }, [tab, searching]);

  return (
    <div ref={rootRef} className="min-h-full rounded-md border border-ink-faint/40 bg-canvas-raised selection:bg-gold/30">
      <div className="sticky top-0 z-10 rounded-t-md bg-canvas-raised px-3 pt-3 [@media(max-height:480px)]:static">
        <div className="relative">
          <Search size={16} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            inputMode="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search rules, costs, pieces"
            aria-label="Search rules"
            autoComplete="off"
            spellCheck={false}
            className={`${fieldClass({ size: 'sm' })} w-full pl-9 pr-10`}
          />
          {query && (
            <Button
              variant="unstyled"
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="absolute right-1 top-1/2 -translate-y-1/2 p-2 rounded-md text-ink-soft hover:bg-canvas-sunken hover:text-ink"
            >
              <X size={16} />
            </Button>
          )}
        </div>
        {searching ? (
          <p
            role="status"
            className={results.length === 0 ? 'sr-only' : 'm-0 mt-2 pb-2 text-sm text-ink-soft border-b border-ink-faint/30'}
          >
            {results.length === 0 ? 'No results' : results.length === 1 ? '1 result' : `${results.length} results`} across all topics
          </p>
        ) : (
          <TabBar className="mt-2" tabs={INFO_TABS.map((t) => ({ key: t.key, label: t.label }))} active={tab} onChange={onTab} />
        )}
      </div>
      {searching ? (
        <SearchResults results={results} query={query} onClear={() => setQuery('')} />
      ) : (
        <div role="tabpanel" aria-label={INFO_TABS.find((t) => t.key === tab)?.label}>
          <TabContent entries={tabEntries} />
        </div>
      )}
    </div>
  );
};

/**
 * The Info modal: a searchable rulebook with four tabs (Pieces, Turn & Battle,
 * Economy, Scoring). Content the room's piece flags disable never appears,
 * in a tab or in search results. Reopens on the last tab used.
 */
const InfoModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { gameRoom } = useGameState();
  const [tab, setTab] = useState<InfoTab>('pieces');
  const cannons = gameRoom ? effectiveCannonsEnabled(gameRoom) : false;
  const walls = gameRoom?.wallsEnabled === true;
  const ships = gameRoom?.shipsEnabled === true;
  const turnMode = gameRoom?.turnMode;
  const entries = useMemo(
    () => buildInfoEntries({ flags: { cannons, walls, ships }, turnMode }),
    [cannons, walls, ships, turnMode],
  );

  return (
    <Modal portal fullScreenOnMobile open={open} onClose={onClose} title="Info" aria-label="Game info" width="max-w-[640px]">
      <InfoBody entries={entries} tab={tab} onTab={setTab} onClose={onClose} />
    </Modal>
  );
};

export default InfoModal;
