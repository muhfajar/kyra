// Native distributions already contain the assets. Online cookie transport is web-only.
export function useShell() {
  return { ready: true, online: false };
}
