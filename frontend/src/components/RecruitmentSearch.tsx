import { useEffect, useId, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { useData } from '../api';
import type { SearchSuggestion } from '../types';

const suggestionTypeLabel: Record<SearchSuggestion['type'], string> = {
  post: '招募',
  topic: '主题',
  category: '分区',
  tag: '标签',
  query: '拼写建议',
};

export function RecruitmentSearch({
  searchText, onChange, onSubmit, onSuggestion, discover = false, children,
}: {
  searchText: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onSuggestion: (suggestion: SearchSuggestion) => void;
  discover?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  const label = discover ? '招募关键词' : '站内搜索';
  const placeholder = discover ? '搜索招募、主题、岗位或标签' : '搜索课程、赛事或招募';
  const [suggestionQuery, setSuggestionQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const suggestionData = useData<SearchSuggestion[]>(searchFocused && suggestionQuery
    ? '/search/suggestions?' + new URLSearchParams({ q: suggestionQuery })
    : null);
  const suggestions = (suggestionData.data ?? []).filter((suggestion) => !discover || suggestion.type !== 'tag');
  const searchValue = searchText.trim();
  const suggestionsReady = suggestionQuery === searchValue;
  const showSuggestions = searchFocused && Boolean(searchValue);

  useEffect(() => {
    if (!searchValue) {
      setSuggestionQuery('');
      setActiveSuggestion(-1);
      return;
    }
    const timer = window.setTimeout(() => setSuggestionQuery(searchValue), 180);
    return () => window.clearTimeout(timer);
  }, [searchValue]);

  function chooseSuggestion(suggestion: SearchSuggestion) {
    setSearchFocused(false);
    setActiveSuggestion(-1);
    onSuggestion(suggestion);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (showSuggestions && suggestionsReady && !suggestionData.loading && activeSuggestion >= 0 && suggestions[activeSuggestion]) {
      chooseSuggestion(suggestions[activeSuggestion]);
      return;
    }
    setSearchFocused(false);
    setActiveSuggestion(-1);
    onSubmit(searchValue);
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' && showSuggestions && suggestionsReady && !suggestionData.loading) {
      event.preventDefault();
      setActiveSuggestion((index) => suggestions.length
        ? (index + 1) % suggestions.length
        : -1);
    } else if (event.key === 'ArrowUp' && showSuggestions && suggestionsReady && !suggestionData.loading) {
      event.preventDefault();
      setActiveSuggestion((index) => suggestions.length
        ? (index <= 0 ? suggestions.length - 1 : index - 1)
        : -1);
    } else if (event.key === 'Escape') {
      setSearchFocused(false);
      setActiveSuggestion(-1);
    }
  }

  return (
    <div
      className="home-search-container"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setSearchFocused(false);
          setActiveSuggestion(-1);
        }
      }}
    >
      <form
        className={discover ? 'search discover-search-form' : 'home-search'}
        role="search"
        aria-label={discover ? '搜索招募' : label}
        onSubmit={submitSearch}
      >
        {!discover && (
          <svg className="home-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="10.8" cy="10.8" r="6.8" />
            <path d="m16 16 4.5 4.5" strokeLinecap="round" />
          </svg>
        )}
        <input
          className={discover ? 'discover-keyword' : undefined}
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showSuggestions}
          aria-controls={showSuggestions ? id + '-suggestions' : undefined}
          aria-activedescendant={showSuggestions && activeSuggestion >= 0
            ? `${id}-option-${activeSuggestion}`
            : undefined}
          value={searchText}
          maxLength={80}
          onChange={(event) => {
            onChange(event.target.value);
            setSearchFocused(true);
            setActiveSuggestion(-1);
          }}
          onFocus={() => setSearchFocused(true)}
          onKeyDown={handleSearchKeyDown}
          placeholder={placeholder}
        />
        {discover ? (
          <div className="discover-search-actions">
            <button type="submit" className="btn discover-search-submit" aria-label="搜索招募">
              <span className="discover-search-submit-text">搜索招募</span>
              <svg className="discover-search-submit-icon" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="10.8" cy="10.8" r="6.4" />
                <path d="m15.5 15.5 4.2 4.2" />
              </svg>
            </button>
            {children}
          </div>
        ) : (
          <button type="submit" aria-label="搜索" disabled={!searchValue}>搜索</button>
        )}
      </form>
      {showSuggestions && (
        <div className="home-search-suggestions" id={id + '-suggestions'} role="listbox" aria-label="搜索建议">
          {!suggestionsReady || suggestionData.loading ? (
            <div className="home-search-message">正在查找建议…</div>
          ) : suggestionData.error ? (
            <div className="home-search-message">建议暂不可用，仍可按回车搜索。</div>
          ) : suggestions.length ? suggestions.map((suggestion, index) => (
            <button
              className={'home-search-suggestion' + (activeSuggestion === index ? ' active' : '')}
              id={`${id}-option-${index}`}
              key={`${suggestion.type}-${suggestion.id ?? suggestion.label}`}
              type="button"
              role="option"
              aria-selected={activeSuggestion === index}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => chooseSuggestion(suggestion)}
            >
              <span className="home-search-suggestion-type">{suggestionTypeLabel[suggestion.type]}</span>
              <span className="home-search-suggestion-copy">
                <strong>{suggestion.label}</strong>
                {suggestion.description && <small>{suggestion.description}</small>}
              </span>
              <span className="home-search-suggestion-arrow" aria-hidden="true">↗</span>
            </button>
          )) : (
            <div className="home-search-message">没有匹配建议，按回车搜索全部结果。</div>
          )}
        </div>
      )}
    </div>
  );
}
