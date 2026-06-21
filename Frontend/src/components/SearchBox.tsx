import { useState, useEffect, useRef, useMemo } from "react";
import "./SearchBox.css";

interface Suggestion {
  id: number;
  query: string;
  count: number;
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "k";
  return n.toString();
}

function HighlightedQuery({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;

  // Case-insensitive prefix split.
  const lower = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  if (!lower.startsWith(lowerQ)) {
    return <>{text}</>;
  }

  const head = text.slice(0, q.length);
  const tail = text.slice(q.length);
  return (
    <>
      <span className="match">{head}</span>
      <span className="tail">{tail}</span>
    </>
  );
}

export default function SearchBox() {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [isFocused, setIsFocused] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [trending, setTrending] = useState<string[]>([]);
  const debounceTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Fetch Trending on mount
  useEffect(() => {
    fetch("http://localhost:5000/api/v2/trending")
      .then((res) => res.json())
      .then((result) => setTrending(result.data || []))
      .catch((err) => console.error("Failed to load trending:", err));
  }, []);

  useEffect(() => {
    if (debounceTimeout.current) clearTimeout(debounceTimeout.current);
    if (!query.trim()) {
      setSuggestions([]);
      setError(null);
      return;
    }

    setIsLoading(true);
    setError(null);

    debounceTimeout.current = setTimeout(async () => {
      try {
        const response = await fetch(
          `http://localhost:5000/api/v2/suggest?q=${encodeURIComponent(query)}`
        );
        if (!response.ok) throw new Error("Network response was not ok");
        const result = await response.json();
        setSuggestions(result.data || []);
      } catch (err) {
        console.error("Failed to fetch suggestions:", err);
        setError("Failed to fetch suggestions. Please try again.");
      } finally {
        setIsLoading(false);
      }
    }, 300);

    return () => {
      if (debounceTimeout.current) clearTimeout(debounceTimeout.current);
    };
  }, [query]);

  const handleSearch = async (searchQuery: string) => {
    if (!searchQuery.trim()) return;

    setQuery(searchQuery);
    setIsFocused(false);

    try {
      await fetch("http://localhost:5000/api/v1/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: searchQuery }),
      });
    } catch (error) {
      console.error("Failed to save search:", error);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (selectedIndex < suggestions.length - 1) {
        setSelectedIndex(selectedIndex + 1);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (selectedIndex > 0) {
        setSelectedIndex(selectedIndex - 1);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (selectedIndex >= 0 && selectedIndex < suggestions.length) {
        handleSearch(suggestions[selectedIndex].query);
      } else {
        handleSearch(query);
      }
    }
  };

  // Reset selected index when query changes
  useEffect(() => {
    setSelectedIndex(-1);
  }, [query]);

  const showDropdown = isFocused && (suggestions.length > 0 || isLoading || error);
  const trendingItems = useMemo(
    () => trending.slice(0, 8).map((t, i) => ({ term: t, rank: i + 1 })),
    [trending]
  );

  return (
    <div className="search-container" role="search">
      <header className="topbar">
        <span className="wordmark">
          <span className="wordmark-dot" />
          justsearch
        </span>
        <span className="topbar-meta" />
      </header>

      <section className="hero">
        <h1 className="hero-title gradient-text">
          Search at the speed of thought.
        </h1>
      </section>

      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault();
          handleSearch(query);
        }}
      >
        <div className={`search-card${isFocused ? " is-focused" : ""}`}>
          <div className="input-row">
            <svg
              className="search-icon"
              focusable="false"
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="text"
              className="search-input"
              placeholder="Search 100,000 words…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setIsFocused(true)}
              onBlur={() => setTimeout(() => setIsFocused(false), 200)}
              onKeyDown={handleKeyDown}
              autoComplete="off"
              spellCheck={false}
            />
            {isLoading && <span className="spinner" aria-hidden="true" />}
          </div>

          {showDropdown && (
            <ul className="suggestions" role="listbox">
              {error && <li className="suggestion-error">{error}</li>}
              {suggestions.map((item, index) => (
                <li
                  key={item.id}
                  role="option"
                  aria-selected={index === selectedIndex}
                  className={`suggestion-item${
                    index === selectedIndex ? " is-selected" : ""
                  }`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSearch(item.query)}
                  onMouseEnter={() => setSelectedIndex(index)}
                >
                  <span className="suggestion-text">
                    <HighlightedQuery text={item.query} query={query} />
                  </span>
                  <span className="suggestion-count">{formatCount(item.count)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {trendingItems.length > 0 && (
          <div className="trending">
            <span className="trending-label">Trending</span>
            <ul className="trending-pills">
              {trendingItems.map(({ term, rank }) => (
                <li key={term}>
                  <button
                    type="button"
                    className="trending-pill"
                    onClick={() => handleSearch(term)}
                  >
                    <span className="trending-rank">#{rank}</span>
                    <span className="trending-term">{term}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </div>
  );
}
