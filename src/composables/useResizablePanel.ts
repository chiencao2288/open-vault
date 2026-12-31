import { onBeforeUnmount, ref } from 'vue';

/** Configuration options for {@link useResizablePanel}. */
export interface ResizablePanelOptions {
  /** Edge direction: `'left'` grows as cursor moves right; `'right'` grows as cursor moves left. */
  side: 'left' | 'right';
  /** Getter returning the current panel width in pixels. */
  getWidth: () => number;
  /** Callback invoked with each newly computed width in pixels during drag. */
  onResize: (nextWidth: number) => void;
}

/**
 * Pure component-scoped composable providing pointer-drag resizing for side panels.
 *
 * @param options - Edge direction, current width getter, and resize callback.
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
