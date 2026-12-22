import { useId, useLayoutEffect, useRef, useState, type AriaAttributes, type KeyboardEvent } from 'react';

type Props = Pick<AriaAttributes, 'aria-invalid' | 'aria-describedby'> & {
  label: string;
  required?: boolean;
  value: string;
  options: string[];
  formatOption?: (value: string) => string;
  onChange: (value: string) => void;
  searchPlaceholder?: string;
  disabled?: boolean;
};

function Icon({ kind }: { kind: 'chevron' | 'search' | 'check' }) {
  const paths = { chevron: 'm5 8 5 5 5-5', search: 'M13 13l4 4M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0', check: 'm3 10 4 4 9-9' };
  return <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={paths[kind]} /></svg>;
}

export function Combobox({ label, value, options, formatOption = option => option, onChange, searchPlaceholder, disabled, required, ...validation }: Props) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [above, setAbove] = useState(false);
  const [height, setHeight] = useState(320);
  const matches = options.filter(option => formatOption(option).includes(query.trim()));
  const activeId = open && matches[active] !== undefined ? id + '-option-' + active : undefined;

  function expand() {
    setQuery('');
    setActive(Math.max(0, options.indexOf(value)));
    setOpen(true);
  }
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function select(option: string) {
    onChange(option);
    close();
  }
  function keyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) expand();
      else setActive(i => Math.max(0, Math.min(matches.length - 1, i + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (open && event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (open && event.key === 'Enter') {
      event.preventDefault();
      if (matches[active] !== undefined) select(matches[active]);
    }
  }

  useLayoutEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    function position() {
      const rect = trigger.current!.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      const below = top + (viewport?.height ?? window.innerHeight) - rect.bottom - 12;
      const aboveSpace = rect.top - top - 12;
      const desired = Math.min(320, options.length * 38 + (searchPlaceholder ? 60 : 0) + 10);
      const up = below < desired && aboveSpace > below;
      setAbove(up);
      setHeight(Math.max(0, Math.min(320, up ? aboveSpace : below)));
    }
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    position();
    search.current?.focus({ preventScroll: true });
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open, options.length, searchPlaceholder]);

  useLayoutEffect(() => {
    const menu = list.current;
    const row = menu?.children[active] as HTMLElement | undefined;
    if (!menu || !row) return;
    if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight;
  }, [open, active, query, height]);

  return <div className="field react-field">
    <label htmlFor={id} id={id + '-label'}>{label}{required && <span className="required-marker" aria-hidden="true"> *</span>}</label>
    <div className="combo" ref={root} onBlur={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      <button {...validation} type="button" id={id} ref={trigger} role="combobox" aria-required={required} aria-labelledby={id + '-label'}
        aria-expanded={open} aria-controls={open ? id + '-list' : undefined}
        aria-activedescendant={!searchPlaceholder ? activeId : undefined} disabled={disabled}
        className="combo-trigger" data-selected={!!value} onClick={() => open ? close() : expand()} onKeyDown={keyDown}>
        {value ? formatOption(value) : '请选择' + label}<Icon kind="chevron" />
      </button>
      {open && <div className="combo-panel" data-above={above} style={{ maxHeight: height }}>
        {searchPlaceholder && <div className="combo-search"><Icon kind="search" />
          <input ref={search} aria-label={searchPlaceholder} placeholder={searchPlaceholder}
            role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={id + '-list'} aria-activedescendant={activeId}
            value={query} onChange={e => { setQuery(e.target.value); setActive(0); }} onKeyDown={keyDown} />
        </div>}
        <ul id={id + '-list'} ref={list} role="listbox" aria-labelledby={id + '-label'}>
          {matches.map((option, i) => <li key={option} id={id + '-option-' + i} role="option"
            aria-selected={value === option} data-active={i === active} onPointerDown={e => e.preventDefault()}
            onClick={() => select(option)}>{formatOption(option)}{value === option && <Icon kind="check" />}</li>)}
        </ul>
        {!matches.length && <div className="combo-empty" role="status">未找到相关{label}</div>}
      </div>}
    </div>
  </div>;
}
