import { renderHook, act } from '@testing-library/react';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { useWordHighlight, WordHighlightProvider } from './WordHighlightContext';

describe('WordHighlightContext', () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <WordHighlightProvider>{children}</WordHighlightProvider>
  );

  const createWordDom = () => {
    const host = document.createElement('div');
    host.innerHTML = `
      <span class="word-token" data-word="hello" data-word-normalized="hello">hello</span>
      <span class="word-token" data-word="HELLO" data-word-normalized="hello">HELLO</span>
      <span class="word-token" data-word="world" data-word-normalized="world">world</span>
      <span data-word="ignored" data-word-normalized="ignored">ignored</span>
    `;
    document.body.append(host);
    const tokens = Array.from(host.querySelectorAll<HTMLElement>('.word-token'));
    return { host, tokens };
  };

  const createMouseEvent = (target: HTMLElement, currentTarget: HTMLElement): React.MouseEvent =>
    ({
      target,
      currentTarget,
    }) as unknown as React.MouseEvent;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('should initialize with stable mouse handlers', () => {
    const { result } = renderHook(() => useWordHighlight(), { wrapper });

    expect(result.current.handleMouseOver).toEqual(expect.any(Function));
    expect(result.current.handleMouseOut).toEqual(expect.any(Function));
  });

  it('should highlight matching word token nodes on mouse over after delay', () => {
    const { result } = renderHook(() => useWordHighlight(), { wrapper });
    const { host, tokens } = createWordDom();

    act(() => {
      result.current.handleMouseOver(createMouseEvent(tokens[0]!, host));
    });

    expect(tokens[0]).not.toHaveClass('word-highlight');
    expect(tokens[1]).not.toHaveClass('word-highlight');

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(tokens[0]).toHaveClass('word-highlight');
    expect(tokens[1]).toHaveClass('word-highlight');
    expect(tokens[2]).not.toHaveClass('word-highlight');
  });

  it('should clear highlighted token nodes on mouse out', () => {
    const { result } = renderHook(() => useWordHighlight(), { wrapper });
    const { host, tokens } = createWordDom();

    act(() => {
      result.current.handleMouseOver(createMouseEvent(tokens[0]!, host));
      vi.advanceTimersByTime(200);
    });

    expect(tokens[0]).toHaveClass('word-highlight');

    act(() => {
      result.current.handleMouseOut();
    });

    expect(tokens[0]).not.toHaveClass('word-highlight');
    expect(tokens[1]).not.toHaveClass('word-highlight');
  });

  it('should cancel pending highlight on mouse out', () => {
    const { result } = renderHook(() => useWordHighlight(), { wrapper });
    const { host, tokens } = createWordDom();

    act(() => {
      result.current.handleMouseOver(createMouseEvent(tokens[0]!, host));
      result.current.handleMouseOut();
    });

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(tokens[0]).not.toHaveClass('word-highlight');
    expect(tokens[1]).not.toHaveClass('word-highlight');
  });

  it('should not highlight if target is not a word token element', () => {
    const { result } = renderHook(() => useWordHighlight(), { wrapper });
    const { host } = createWordDom();
    const ignored = host.querySelector<HTMLElement>('[data-word="ignored"]')!;

    act(() => {
      result.current.handleMouseOver(createMouseEvent(ignored, host));
      vi.advanceTimersByTime(200);
    });

    expect(document.querySelectorAll('.word-highlight')).toHaveLength(0);
  });

  it('should not highlight if data-word attribute is missing', () => {
    const { result } = renderHook(() => useWordHighlight(), { wrapper });
    const host = document.createElement('div');
    host.innerHTML = '<span class="word-token" data-word-normalized="missing">missing</span>';
    document.body.append(host);
    const token = host.querySelector<HTMLElement>('.word-token')!;

    act(() => {
      result.current.handleMouseOver(createMouseEvent(token, host));
      vi.advanceTimersByTime(200);
    });

    expect(token).not.toHaveClass('word-highlight');
  });

  it('should update highlighted token nodes when moving to a different word', () => {
    const { result } = renderHook(() => useWordHighlight(), { wrapper });
    const { host, tokens } = createWordDom();

    act(() => {
      result.current.handleMouseOver(createMouseEvent(tokens[0]!, host));
      vi.advanceTimersByTime(200);
    });

    expect(tokens[0]).toHaveClass('word-highlight');
    expect(tokens[2]).not.toHaveClass('word-highlight');

    act(() => {
      result.current.handleMouseOver(createMouseEvent(tokens[2]!, host));
      vi.advanceTimersByTime(200);
    });

    expect(tokens[0]).not.toHaveClass('word-highlight');
    expect(tokens[1]).not.toHaveClass('word-highlight');
    expect(tokens[2]).toHaveClass('word-highlight');
  });

  it('should clear highlighted token nodes on provider unmount', () => {
    const { result, unmount } = renderHook(() => useWordHighlight(), { wrapper });
    const { host, tokens } = createWordDom();

    act(() => {
      result.current.handleMouseOver(createMouseEvent(tokens[0]!, host));
      vi.advanceTimersByTime(200);
    });

    expect(tokens[0]).toHaveClass('word-highlight');

    unmount();

    expect(tokens[0]).not.toHaveClass('word-highlight');
    expect(tokens[1]).not.toHaveClass('word-highlight');
  });

  it('should throw error when used outside provider', () => {
    // This test doesn't use the wrapper to test the error case
    const { result } = renderHook(() => {
      try {
        return useWordHighlight();
      } catch (error) {
        return { error };
      }
    });

    expect((result.current as { error: unknown }).error).toEqual(
      new Error('useWordHighlight must be used within a WordHighlightProvider'),
    );
  });
});
