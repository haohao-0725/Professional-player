import { useEffect, useRef } from 'react';

export interface GlobalShortcutHandlers {
  onTogglePlayPause: () => void;
  onFadeOutPause: () => void;
  onSeekBackward: (fine: boolean) => void;
  onSeekForward: (fine: boolean) => void;
  onSelectPrev: () => void;
  onSelectNext: () => void;
  onLoadSelected: () => void;
  onRestartTrack: () => void;
  onToggleMute: () => void;
  onUndoEnvelope: () => void;
  onRedoEnvelope: () => void;
  disabled?: boolean;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * Returns true ONLY when the user is actively typing inside a text input / textarea / contentEditable.
 * Buttons, sliders, dropdowns, checkboxes, and canvases deliberately return false so clicking them
 * with the mouse NEVER hijacks live PA keyboard shortcuts (Space / Shift+Space / Arrows / Mute).
 */
export function isEditableTextFocus(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : (document.activeElement as HTMLElement | null);
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type?.toLowerCase() ?? 'text';
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

/**
 * Bulletproof capture-phase global shortcut listener for live PA control.
 *
 * Guarantees that clicking buttons, range sliders, selects, or the waveform canvas with the left
 * mouse button can NEVER disable or hijack Space / Shift+Space / Arrow / Mute shortcuts.
 */
export function useGlobalShortcuts(handlers: GlobalShortcutHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    // Defense-in-depth: release focus from non-text buttons/range inputs after mouse interaction.
    const onPointerUp = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && !isEditableTextFocus(active) && active.tagName !== 'SELECT') {
        active.blur();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const h = ref.current;
      if (h.disabled) return;
      if (e.isComposing || e.keyCode === 229) return;

      if (isEditableTextFocus(e.target)) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;

      if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) {
          h.onRedoEnvelope();
        } else {
          h.onUndoEnvelope();
        }
        return;
      }

      if (mod && !e.altKey && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        e.stopPropagation();
        h.onRedoEnvelope();
        return;
      }

      if (mod || e.altKey) {
        return;
      }

      switch (e.code) {
        case 'Space': {
          e.preventDefault();
          e.stopPropagation();
          if (e.repeat) return;
          if (e.shiftKey) {
            h.onFadeOutPause();
          } else {
            h.onTogglePlayPause();
          }
          break;
        }
        case 'ArrowLeft': {
          e.preventDefault();
          e.stopPropagation();
          h.onSeekBackward(e.shiftKey);
          break;
        }
        case 'ArrowRight': {
          e.preventDefault();
          e.stopPropagation();
          h.onSeekForward(e.shiftKey);
          break;
        }
        case 'ArrowUp': {
          e.preventDefault();
          e.stopPropagation();
          h.onSelectPrev();
          break;
        }
        case 'ArrowDown': {
          e.preventDefault();
          e.stopPropagation();
          h.onSelectNext();
          break;
        }
        case 'Enter': {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            h.onLoadSelected();
          }
          break;
        }
        case 'Digit0': {
          // Main keyboard top-row '0' only (explicitly excludes Numpad0).
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            h.onRestartTrack();
          }
          break;
        }
        case 'Home': {
          e.preventDefault();
          e.stopPropagation();
          h.onRestartTrack();
          break;
        }
        case 'KeyM': {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            h.onToggleMute();
          }
          break;
        }
      }
    };

    // Bubble-phase Escape handler: lets text inputs cancel edits (e.g. inline memo) FIRST,
    // then blurs any remaining focused text field so live PA shortcuts immediately resume.
    const onBubbleKeyDown = (e: KeyboardEvent) => {
      const h = ref.current;
      if (h.disabled || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape' && isEditableTextFocus(e.target)) {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keydown', onBubbleKeyDown, false);
    window.addEventListener('pointerup', onPointerUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keydown', onBubbleKeyDown, false);
      window.removeEventListener('pointerup', onPointerUp, true);
    };
  }, []);
}
