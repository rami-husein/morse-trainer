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

  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerEnd);
  canvas.addEventListener("pointercancel", onPointerEnd);
  canvas.addEventListener("lostpointercapture", onPointerEnd);
  canvas.addEventListener("contextmenu", onContextMenu);

  // --- Keyboard: Space ---
  const isSpace = (e: KeyboardEvent): boolean => e.code === "Space" || e.key === " ";

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!isSpace(e)) return;
    e.preventDefault();
    if (e.repeat) return;
    down("space");
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (!isSpace(e)) return;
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
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
