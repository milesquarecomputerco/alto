/**
 * A Rex key from rex/alto.lua as it's pressed here. Off macOS alto.lua also binds its cmd keys with ctrl+alt, since
 * Linux desktops keep Super for the window manager and Rex's Linux app uses ctrl+shift; keep the two in sync.
 */
export function rexKey(macKey: string) {
  if (process.platform === "darwin") return macKey;
  return macKey.replace(/^cmd\+shift\+/, "ctrl+alt+").replace(/^cmd\+/, "ctrl+alt+").replace("+option+", "+shift+");
}
