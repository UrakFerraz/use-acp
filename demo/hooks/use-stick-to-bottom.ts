import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// Within this many pixels of the bottom still counts as "at the bottom"
const BOTTOM_THRESHOLD = 48;

/**
 * Keeps a scroll container pinned to its latest content while the user is at the bottom.
 *
 * - Content growth (streamed text, async code highlighting, expanding sections) follows
 *   only when already at the bottom, so scrolling up to read is never interrupted.
 * - Changing `resetKey` (e.g. switching sessions) jumps straight to the bottom.
 */
export function useStickToBottom(resetKey: unknown) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  const setPinned = useCallback((pinned: boolean) => {
    atBottomRef.current = pinned;
    setAtBottom(pinned);
  }, []);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "instant") => {
      const el = scrollRef.current;
      if (!el) return;
      setPinned(true);
      el.scrollTo({ top: el.scrollHeight, behavior });
    },
    [setPinned],
  );

  const lastScrollTopRef = useRef(0);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const scrolledUp = el.scrollTop < lastScrollTopRef.current;
    lastScrollTopRef.current = el.scrollTop;
    // Only the user scrolling up unpins; a smooth scroll down passes through "far away" states
    if (distance < BOTTOM_THRESHOLD) {
      if (!atBottomRef.current) setPinned(true);
    } else if (scrolledUp && atBottomRef.current) {
      setPinned(false);
    }
  }, [setPinned]);

  // Open at the latest message, before paint so there is no visible scroll from the top
  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey is the trigger
  useLayoutEffect(() => {
    scrollToBottom();
  }, [resetKey, scrollToBottom]);

  // Follow content growth, and the viewport shrinking (a taller composer below it), while pinned
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const observer = new ResizeObserver(() => {
      const el = scrollRef.current;
      if (el && atBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(content);
    if (scrollRef.current) observer.observe(scrollRef.current);
    return () => observer.disconnect();
  }, []);

  return { scrollRef, contentRef, atBottom, onScroll, scrollToBottom };
}
