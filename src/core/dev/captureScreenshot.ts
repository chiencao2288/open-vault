import { getTauriInternals } from '../platform/capabilities';
import { useI18nStore } from '../stores/i18n.store';
import { useOverlayStore } from '../stores/overlay.store';
import { useShellStore } from '../stores/shell.store';

/**
 * Metadata returned by Tauri's `dev_capture_screenshot` IPC command.
 */
export interface DevScreenshotResult {
  path: string;
  latestPath: string;
  window: string;
  title: string;
  width: number;
  height: number;
  bytes: number;
  timestampMs: number;
}

/**
 * Options accepted by {@link captureDevScreenshot}.
 */
export interface CaptureDevScreenshotOptions {
  targetWindow?: string;
  fullDocument?: boolean;
  tag?: string;
  outPath?: string;
  silent?: boolean;
}

/**
 * Captures a PNG screenshot of the active Open Vault window when Developer CLI Mode is enabled.
 *
 * @param  options
 *         Optional window target, document region, filename tag, output path, and toast flag.
 * @returns Resolved {@link DevScreenshotResult}, or `null` when Developer CLI Mode is inactive.
 */
export async function captureDevScreenshot(
  options: CaptureDevScreenshotOptions = {}
): Promise<DevScreenshotResult | null> {
  const tauri = getTauriInternals();
  if (!tauri) return null;

  const shell = useShellStore();
  if (!shell.devCliEnabled) return null;

  const overlay = useOverlayStore();
  const i18n = useI18nStore();

  try {
    const result = await tauri.invoke<DevScreenshotResult>('dev_capture_screenshot', {
      targetWindow: options.targetWindow ?? null,
      fullDocument: options.fullDocument ?? false,
      tag: options.tag ?? null,
      outPath: options.outPath ?? null,
    });
    if (!options.silent) {
      const fileName = result.path.split(/[\\/]/).pop() || result.path;
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.devScreenshotSaved'),
        message: `${fileName} (${result.width}×${result.height})`,
      });
    }
    return result;
  } catch (err) {
    if (!options.silent) {
      overlay.pushToast({
        level: 'error',
        title: i18n.t('toast.devScreenshotError'),
        message: err instanceof Error ? err.message : String(err),
      });
    }
    throw err;
  }
}
