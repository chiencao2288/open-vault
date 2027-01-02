import { onBeforeUnmount, onMounted, type Ref } from 'vue';

/**
 * Component-scoped composable invoking `onOutside` whenever a pointer down
 * occurs outside `targetRef` or when Escape is pressed while active.
 *
 * @param  targetRef
 *         Ref pointing to the target container element.
 * @param  isActive
 *         Getter returning whether outside-click detection is currently enabled.
 * @param  onOutside
 *         Callback fired upon outside click or Escape keypress.
 */
export function useClickOutside(
  targetRef: Ref<HTMLElement | null>,
  isActive: () => boolean,
  onOutside: () => void
): void {
  function handlePointerDown(event: MouseEvent): void {
    if (!isActive()) return;
    const el = targetRef.value;
    if (!el) return;
    if (event.target instanceof Node && !el.contains(event.target)) {
      onOutside();
    }
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (!isActive()) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      onOutside();
    }
  }

  onMounted(() => {
    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
  });

  onBeforeUnmount(() => {
    window.removeEventListener('mousedown', handlePointerDown, true);
    window.removeEventListener('keydown', handleKeyDown, true);
  });
}
