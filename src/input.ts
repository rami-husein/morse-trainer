export interface InputCallbacks {
  onDown(t: number): void;
  onUp(t: number): void;
}

/**
 * One logical telegraph key fed by several sources (pointer and Space).
 * The key is down while any source is held; onDown fires only on the
 * none-held -> held transition and onUp only when the last source releases.
 * Returns a detach function.
 */
export function attachInput(canvas: HTMLCanvasElement, callbacks: InputCallbacks): () => void {
  const held = new Set<string>();
  let activePointerId: number | null = null;

  const down = (source: string): void => {
    if (held.has(source)) return;
    const wasIdle = held.size === 0;
    held.add(source);
    if (wasIdle) callbacks.onDown(performance.now());
  };

  const up = (source: string): void => {
    if (!held.has(source)) return;
    held.delete(source);
    if (held.size === 0) callbacks.onUp(performance.now());
  };

  const releaseAll = (): void => {
    if (held.size === 0) return;
    held.clear();
    if (activePointerId !== null) {
      try {
        if (canvas.hasPointerCapture(activePointerId)) canvas.releasePointerCapture(activePointerId);
      } catch {
        // Pointer may already be gone; nothing to release.
      }
      activePointerId = null;
    }
    callbacks.onUp(performance.now());
  };

  // --- Pointer (mouse + touch + pen) on the 3D canvas ---
  const onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Belt-and-braces: drop any stray selection before starting to key.
    window.getSelection()?.removeAllRanges();
    e.preventDefault();
    activePointerId = e.pointerId;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Capture is best-effort (e.g. synthetic events).
    }
    down("pointer");
  };

  const onPointerEnd = (e: PointerEvent): void => {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    activePointerId = null;
    up("pointer");
  };

  const onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  // Mobile long-press gestures (text selection, magnifier, callout) run off
  // touchstart, not pointerdown: cancel the default there too. Pointer events
  // still fire, so keying is unaffected. selectstart covers the same ground.
  const onTouchStart = (e: TouchEvent): void => {
    e.preventDefault();
  };

  const onSelectStart = (e: Event): void => {
    e.preventDefault();
  };

  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerEnd);
  canvas.addEventListener("pointercancel", onPointerEnd);
  canvas.addEventListener("lostpointercapture", onPointerEnd);
  canvas.addEventListener("contextmenu", onContextMenu);
  canvas.addEventListener("touchstart", onTouchStart, { passive: false });
  canvas.addEventListener("selectstart", onSelectStart);

  // --- Keyboard: Space ---
  const isSpace = (e: KeyboardEvent): boolean => e.code === "Space" || e.key === " ";

  // Space must type normally in text fields (e.g. the decode challenge answer
  // input): when one is focused, Space is ignored entirely here (no keying and
  // no preventDefault). Range inputs and buttons are not text entry.
  const NON_TEXT_INPUT_TYPES = new Set([
    "range", "checkbox", "radio", "button", "submit", "reset", "color", "file", "image", "hidden",
  ]);
  const isTextEntry = (el: Element | null): boolean => {
    if (!el) return false;
    if (el instanceof HTMLTextAreaElement) return true;
    if (el instanceof HTMLInputElement) {
      const type = (el.getAttribute("type") ?? "text").toLowerCase();
      return !NON_TEXT_INPUT_TYPES.has(type);
    }
    return el instanceof HTMLElement && el.isContentEditable;
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!isSpace(e)) return;
    if (isTextEntry(document.activeElement)) return;
    e.preventDefault();
    if (e.repeat) return;
    down("space");
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (!isSpace(e)) return;
    if (isTextEntry(document.activeElement)) return;
    e.preventDefault();
    up("space");
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  // --- Losing focus or hiding the page releases everything ---
  const onBlur = (): void => releaseAll();
  const onVisibilityChange = (): void => {
    if (document.hidden) releaseAll();
  };
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    releaseAll();
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointerup", onPointerEnd);
    canvas.removeEventListener("pointercancel", onPointerEnd);
    canvas.removeEventListener("lostpointercapture", onPointerEnd);
    canvas.removeEventListener("contextmenu", onContextMenu);
    canvas.removeEventListener("touchstart", onTouchStart);
    canvas.removeEventListener("selectstart", onSelectStart);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
