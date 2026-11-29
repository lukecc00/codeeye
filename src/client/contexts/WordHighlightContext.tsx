import React, {
  createContext,
  useContext,
  useCallback,
  useMemo,
  useRef,
  useEffect,
  type ReactNode,
} from 'react';

import { normalizeWord } from '../utils/wordDetection';

const HOVER_DELAY_MS = 200;

interface WordHighlightContextValue {
  handleMouseOver: (e: React.MouseEvent) => void;
  handleMouseOut: () => void;
}

const WordHighlightContext = createContext<WordHighlightContextValue | undefined>(undefined);

export function WordHighlightProvider({ children }: { children: ReactNode }) {
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const highlightedWordRef = useRef<string | null>(null);
  const highlightedNodesRef = useRef<HTMLElement[]>([]);

  const clearHighlightTimeout = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const clearHighlightedNodes = useCallback(() => {
    highlightedNodesRef.current.forEach((node) => {
      node.classList.remove('word-highlight');
    });
    highlightedNodesRef.current = [];
    highlightedWordRef.current = null;
  }, []);

  const applyHighlight = useCallback(
    (word: string) => {
      const normalizedWord = normalizeWord(word);
      if (!normalizedWord || highlightedWordRef.current === normalizedWord) {
        return;
      }

      clearHighlightedNodes();

      const nodes = Array.from(
        document.querySelectorAll<HTMLElement>(
          `.word-token[data-word-normalized="${normalizedWord}"]`,
        ),
      );
      nodes.forEach((node) => {
        node.classList.add('word-highlight');
      });
      highlightedNodesRef.current = nodes;
      highlightedWordRef.current = normalizedWord;
    },
    [clearHighlightedNodes],
  );

  const handleMouseOver = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target as HTMLElement;

      // Check if target is a word token element. Using DOM class updates keeps
      // hover highlighting off the React render path; otherwise every word hover
      // rerenders every visible syntax-highlighted line in large diffs.
      const wordToken = target.closest<HTMLElement>('.word-token');
      if (!wordToken || !e.currentTarget.contains(wordToken)) {
        return;
      }

      clearHighlightTimeout();

      const word = wordToken.getAttribute('data-word');
      if (!word) {
        return;
      }

      timeoutRef.current = setTimeout(() => {
        applyHighlight(word);
      }, HOVER_DELAY_MS);
    },
    [applyHighlight, clearHighlightTimeout],
  );

  const handleMouseOut = useCallback(() => {
    clearHighlightTimeout();
    clearHighlightedNodes();
  }, [clearHighlightTimeout, clearHighlightedNodes]);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      clearHighlightedNodes();
    };
  }, [clearHighlightedNodes]);

  const value = useMemo<WordHighlightContextValue>(
    () => ({
      handleMouseOver,
      handleMouseOut,
    }),
    [handleMouseOver, handleMouseOut],
  );

  return <WordHighlightContext.Provider value={value}>{children}</WordHighlightContext.Provider>;
}

export function useWordHighlight() {
  const context = useContext(WordHighlightContext);
  if (!context) {
    throw new Error('useWordHighlight must be used within a WordHighlightProvider');
  }
  return context;
}
