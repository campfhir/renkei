/**
 * The predefined code themes: the VS Code themes the highlighter ships
 * (Shiki's bundled themes, each a published VS Code theme). A pick names
 * one as `builtin:<id>` (@renkei/user-prefs' code-themes.ts); its colours
 * are loaded by id where code is drawn (highlighter.ts), so this list is
 * only what the picker shows and what a save is checked against. Pure
 * data: the server checks a save with it without loading a theme.
 * catalog.test.ts holds it to the highlighter's own list.
 */

import type { CodeScheme } from '@renkei/user-prefs/prefs';

export interface BuiltinCodeTheme {
  id: string;
  name: string;
  scheme: CodeScheme;
}

export const BUILTIN_CODE_THEMES: readonly BuiltinCodeTheme[] = [
  { id: 'andromeeda', name: 'Andromeeda', scheme: 'dark' },
  { id: 'aurora-x', name: 'Aurora X', scheme: 'dark' },
  { id: 'ayu-dark', name: 'Ayu Dark', scheme: 'dark' },
  { id: 'ayu-light', name: 'Ayu Light', scheme: 'light' },
  { id: 'ayu-mirage', name: 'Ayu Mirage', scheme: 'dark' },
  { id: 'catppuccin-frappe', name: 'Catppuccin Frappé', scheme: 'dark' },
  { id: 'catppuccin-latte', name: 'Catppuccin Latte', scheme: 'light' },
  { id: 'catppuccin-macchiato', name: 'Catppuccin Macchiato', scheme: 'dark' },
  { id: 'catppuccin-mocha', name: 'Catppuccin Mocha', scheme: 'dark' },
  { id: 'dark-plus', name: 'Dark Plus', scheme: 'dark' },
  { id: 'dracula', name: 'Dracula Theme', scheme: 'dark' },
  { id: 'dracula-soft', name: 'Dracula Theme Soft', scheme: 'dark' },
  { id: 'everforest-dark', name: 'Everforest Dark', scheme: 'dark' },
  { id: 'everforest-light', name: 'Everforest Light', scheme: 'light' },
  { id: 'github-dark', name: 'GitHub Dark', scheme: 'dark' },
  { id: 'github-dark-default', name: 'GitHub Dark Default', scheme: 'dark' },
  { id: 'github-dark-dimmed', name: 'GitHub Dark Dimmed', scheme: 'dark' },
  { id: 'github-dark-high-contrast', name: 'GitHub Dark High Contrast', scheme: 'dark' },
  { id: 'github-light', name: 'GitHub Light', scheme: 'light' },
  { id: 'github-light-default', name: 'GitHub Light Default', scheme: 'light' },
  { id: 'github-light-high-contrast', name: 'GitHub Light High Contrast', scheme: 'light' },
  { id: 'gruvbox-dark-hard', name: 'Gruvbox Dark Hard', scheme: 'dark' },
  { id: 'gruvbox-dark-medium', name: 'Gruvbox Dark Medium', scheme: 'dark' },
  { id: 'gruvbox-dark-soft', name: 'Gruvbox Dark Soft', scheme: 'dark' },
  { id: 'gruvbox-light-hard', name: 'Gruvbox Light Hard', scheme: 'light' },
  { id: 'gruvbox-light-medium', name: 'Gruvbox Light Medium', scheme: 'light' },
  { id: 'gruvbox-light-soft', name: 'Gruvbox Light Soft', scheme: 'light' },
  { id: 'horizon', name: 'Horizon', scheme: 'dark' },
  { id: 'horizon-bright', name: 'Horizon Bright', scheme: 'light' },
  { id: 'houston', name: 'Houston', scheme: 'dark' },
  { id: 'kanagawa-dragon', name: 'Kanagawa Dragon', scheme: 'dark' },
  { id: 'kanagawa-lotus', name: 'Kanagawa Lotus', scheme: 'light' },
  { id: 'kanagawa-wave', name: 'Kanagawa Wave', scheme: 'dark' },
  { id: 'laserwave', name: 'LaserWave', scheme: 'dark' },
  { id: 'light-plus', name: 'Light Plus', scheme: 'light' },
  { id: 'material-theme', name: 'Material Theme', scheme: 'dark' },
  { id: 'material-theme-darker', name: 'Material Theme Darker', scheme: 'dark' },
  { id: 'material-theme-lighter', name: 'Material Theme Lighter', scheme: 'light' },
  { id: 'material-theme-ocean', name: 'Material Theme Ocean', scheme: 'dark' },
  { id: 'material-theme-palenight', name: 'Material Theme Palenight', scheme: 'dark' },
  { id: 'min-dark', name: 'Min Dark', scheme: 'dark' },
  { id: 'min-light', name: 'Min Light', scheme: 'light' },
  { id: 'monokai', name: 'Monokai', scheme: 'dark' },
  { id: 'night-owl', name: 'Night Owl', scheme: 'dark' },
  { id: 'night-owl-light', name: 'Night Owl Light', scheme: 'light' },
  { id: 'nord', name: 'Nord', scheme: 'dark' },
  { id: 'one-dark-pro', name: 'One Dark Pro', scheme: 'dark' },
  { id: 'one-light', name: 'One Light', scheme: 'light' },
  { id: 'plastic', name: 'Plastic', scheme: 'dark' },
  { id: 'poimandres', name: 'Poimandres', scheme: 'dark' },
  { id: 'red', name: 'Red', scheme: 'dark' },
  { id: 'rose-pine', name: 'Rosé Pine', scheme: 'dark' },
  { id: 'rose-pine-dawn', name: 'Rosé Pine Dawn', scheme: 'light' },
  { id: 'rose-pine-moon', name: 'Rosé Pine Moon', scheme: 'dark' },
  { id: 'slack-dark', name: 'Slack Dark', scheme: 'dark' },
  { id: 'slack-ochin', name: 'Slack Ochin', scheme: 'light' },
  { id: 'snazzy-light', name: 'Snazzy Light', scheme: 'light' },
  { id: 'solarized-dark', name: 'Solarized Dark', scheme: 'dark' },
  { id: 'solarized-light', name: 'Solarized Light', scheme: 'light' },
  { id: 'synthwave-84', name: "Synthwave '84", scheme: 'dark' },
  { id: 'tokyo-night', name: 'Tokyo Night', scheme: 'dark' },
  { id: 'vesper', name: 'Vesper', scheme: 'dark' },
  { id: 'vitesse-black', name: 'Vitesse Black', scheme: 'dark' },
  { id: 'vitesse-dark', name: 'Vitesse Dark', scheme: 'dark' },
  { id: 'vitesse-light', name: 'Vitesse Light', scheme: 'light' },
];

export function builtinCodeTheme(id: string): BuiltinCodeTheme | undefined {
  return BUILTIN_CODE_THEMES.find((theme) => theme.id === id);
}

/** Whether `id` is a predefined theme made for this scheme. */
export function isBuiltinCodeTheme(id: string, scheme: CodeScheme): boolean {
  return builtinCodeTheme(id)?.scheme === scheme;
}
