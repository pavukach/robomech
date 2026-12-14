/** Touch device: coarse primary pointer, or `?touch` to try the touch layout on a desktop. */
export const isTouch: boolean =
  new URLSearchParams(location.search).has("touch") || (matchMedia("(pointer: coarse)").matches && navigator.maxTouchPoints > 0);

/** Marks the page for the touch CSS and, on the first tap, goes fullscreen and locks landscape where the browser allows it. */
export function initTouch() {
  if (!isTouch) return;
  document.documentElement.dataset.touch = "1";
  const once = () => {
    window.removeEventListener("pointerup", once);
    const lock = () => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape").catch(() => {});
    const fs = document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
    // orientation lock is only allowed in fullscreen on most browsers; iOS has neither (the portrait overlay covers it)
    if (fs) fs.then(lock, () => {});
    else lock();
  };
  window.addEventListener("pointerup", once);
}
