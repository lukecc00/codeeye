import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { WordHighlightProvider } from '../contexts/WordHighlightContext';

import { EnhancedPrismSyntaxHighlighter } from './EnhancedPrismSyntaxHighlighter';

// Mock PrismSyntaxHighlighter
vi.mock('./PrismSyntaxHighlighter', () => ({
  PrismSyntaxHighlighter: ({ code, className, renderToken, onMouseOver, onMouseOut }: any) => {
    // For tests, create tokens that may contain multiple words (like XML/HTML tags)
    const tokens = [{ content: code, types: ['test-token'] }];
    return (
      <span className={className} onMouseOver={onMouseOver} onMouseOut={onMouseOut}>
        {renderToken ? (
          tokens.map((token: any, idx: number) =>
            renderToken(token, idx, () => ({ className: 'token' })),
          )
        ) : (
          <span>{code}</span>
        )}
      </span>
    );
  },
  setCurrentFilename: vi.fn(),
}));

// Mock useWordHighlight
const mockUseWordHighlight = vi.fn();
vi.mock('../contexts/WordHighlightContext', () => ({
  WordHighlightProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useWordHighlight: () => mockUseWordHighlight(),
}));

describe('EnhancedPrismSyntaxHighlighter', () => {
  beforeEach(() => {
    mockUseWordHighlight.mockReturnValue({
      handleMouseOver: vi.fn(),
      handleMouseOut: vi.fn(),
    });
  });

  it('should render code content', () => {
    render(
      <WordHighlightProvider>
        <EnhancedPrismSyntaxHighlighter code="const hello = world" />
      </WordHighlightProvider>,
    );

    expect(screen.getByText(/hello/)).toBeInTheDocument();
    expect(screen.getByText(/world/)).toBeInTheDocument();
  });

  it('should wrap words in spans with word-token class', () => {
    const { container } = render(
      <WordHighlightProvider>
        <EnhancedPrismSyntaxHighlighter code="hello world" />
      </WordHighlightProvider>,
    );

    const wordTokens = container.querySelectorAll('.word-token');
    expect(wordTokens).toHaveLength(2);
    expect(wordTokens[0]).toHaveTextContent('hello');
    expect(wordTokens[1]).toHaveTextContent('world');
  });

  it('should annotate word tokens with normalized words for DOM-based highlighting', () => {
    const { container } = render(
      <WordHighlightProvider>
        <EnhancedPrismSyntaxHighlighter code="hello world Hello" />
      </WordHighlightProvider>,
    );

    const wordTokens = container.querySelectorAll('.word-token');
    expect(wordTokens).toHaveLength(3);
    expect(wordTokens[0]).toHaveAttribute('data-word-normalized', 'hello');
    expect(wordTokens[1]).toHaveAttribute('data-word-normalized', 'world');
    expect(wordTokens[2]).toHaveAttribute('data-word-normalized', 'hello');
    expect(container.querySelectorAll('.word-highlight')).toHaveLength(0);
  });

  it('should call handleMouseOver when hovering a word', () => {
    const handleMouseOver = vi.fn();
    mockUseWordHighlight.mockReturnValue({
      handleMouseOver,
      handleMouseOut: vi.fn(),
    });

    const { container } = render(
      <WordHighlightProvider>
        <EnhancedPrismSyntaxHighlighter code="hello world" />
      </WordHighlightProvider>,
    );

    const firstWord = container.querySelector('.word-token');
    if (firstWord) {
      fireEvent.mouseOver(firstWord);
      expect(handleMouseOver).toHaveBeenCalled();
    }
  });

  it('should call handleMouseOut when leaving a word', () => {
    const handleMouseOut = vi.fn();
    mockUseWordHighlight.mockReturnValue({
      handleMouseOver: vi.fn(),
      handleMouseOut,
    });

    const { container } = render(
      <WordHighlightProvider>
        <EnhancedPrismSyntaxHighlighter code="hello world" />
      </WordHighlightProvider>,
    );

    const firstWord = container.querySelector('.word-token');
    if (firstWord) {
      fireEvent.mouseOut(firstWord);
      expect(handleMouseOut).toHaveBeenCalled();
    }
  });

  it('should handle empty code', () => {
    const { container } = render(
      <WordHighlightProvider>
        <EnhancedPrismSyntaxHighlighter code="" />
      </WordHighlightProvider>,
    );

    const wordTokens = container.querySelectorAll('.word-token');
    expect(wordTokens).toHaveLength(0);
  });

  it('should not mark symbols as word tokens', () => {
    const { container } = render(
      <WordHighlightProvider>
        <EnhancedPrismSyntaxHighlighter code="+ - = ! @" />
      </WordHighlightProvider>,
    );

    const wordTokens = container.querySelectorAll('.word-token');
    expect(wordTokens).toHaveLength(0); // No symbols should be marked as word tokens
  });

  it('should handle XML/HTML-like tokens with multiple words', () => {
    const { container } = render(
      <WordHighlightProvider>
        <EnhancedPrismSyntaxHighlighter code="EnhancedPrismSyntaxHighlighter code" />
      </WordHighlightProvider>,
    );

    const wordTokens = container.querySelectorAll('.word-token');
    expect(wordTokens).toHaveLength(2); // Should detect both words
    expect(wordTokens[0]).toHaveTextContent('EnhancedPrismSyntaxHighlighter');
    expect(wordTokens[1]).toHaveTextContent('code');
  });
});
