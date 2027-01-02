import { onBeforeUnmount, ref } from 'vue';

/**
 * Configuration options accepted by {@link useResizablePanel}.
 */
export interface ResizablePanelOptions {
  /** Edge direction: `'left'` grows moving right; `'right'` grows moving left. */
  side: 'left' | 'right';
  /** Getter returning the current panel width in pixels. */
  getWidth: () => number;
  /** Callback invoked with each newly computed width during pointer drag. */
  onResize: (nextWidth: number) => void;
}

/**
 * Component-scoped composable providing pointer-drag resizing for Dock sidebars.
 *
 * @param  options
 *         Edge direction, current width getter, and resize callback.
 * @returns Reactive `isResizing` flag and `startResize` mousedown handler.
 */
export function useResizablePanel(options: ResizablePanelOptions) {
  const isResizing = ref(false);
  let startX = 0;
  let startWidth = 0;

  function onMouseMove(event: MouseEvent): void {
    const delta = event.clientX - startX;
    const nextWidth = options.side === 'left' ? startWidth + delta : startWidth - delta;
    options.onResize(nextWidth);
  }

  function stopResize(): void {
    if (!isResizing.value) return;
    isResizing.value = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', stopResize);
  }

  function startResize(event: MouseEvent): void {
    event.preventDefault();
    startX = event.clientX;
    startWidth = options.getWidth();
    isResizing.value = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', stopResize);
  }

  onBeforeUnmount(() => {
    stopResize();
  });

  return {
    isResizing,
    startResize,
  };
}
