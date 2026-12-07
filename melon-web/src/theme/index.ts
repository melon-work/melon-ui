import themeConfig from '@/config/theme.json'

export function applyTheme(): void {
  const root = document.documentElement
  for (const [key, value] of Object.entries(themeConfig.colors)) {
    root.style.setProperty(key, value)
  }
}

export function getThemeColors(): Record<string, string> {
  return themeConfig.colors
}
