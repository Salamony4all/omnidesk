/**
 * Unified startup splash visually identical to the initial HTML placeholder in index.html.
 * Prevents any visible font, layout, or color jump while route chunks or initial bootstrap load.
 */
export function StartupSplash() {
  return (
    <div
      data-testid="startup-splash"
      className="min-h-[100dvh] w-full bg-white dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 flex items-center justify-center p-6 select-none"
    >
      <div className="inline-flex items-center gap-2 text-[13px] font-medium tracking-tight opacity-75">
        <span
          className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"
          aria-hidden="true"
        />
        <span>OmniDesk</span>
      </div>
    </div>
  );
}
