// Themes: UI colors (CSS variables) + matching xterm theme. Add one by adding an entry.
// The named community themes use their published palettes (Tokyo Night, Catppuccin, Dracula, Nord, One Dark,
// Rosé Pine, GitHub, Monokai, Everforest, Kanagawa, Solarized, Gruvbox), each with its 16 terminal colors.
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
/** The 16 terminal colors from one string: the 8 normal ones, then the 8 bright ones. */
const ansi = (s) => Object.fromEntries(s.split(' ').map((c, i) => [i < 8 ? NAMES[i] : 'bright' + NAMES[i - 8][0].toUpperCase() + NAMES[i - 8].slice(1), c]));

export const THEMES = {
  'claude-dark': {
    label: 'Claude Dark', dark: true,
    ui: { bg: '#262624', panel: '#1f1e1d', text: '#e8e6dc', muted: '#9c9a92', line: '#3a3936',
      accent: '#d97757', user: '#30302e', code: '#1a1a19', ok: '#7fb069', err: '#e06c5f' },
    term: { background: '#1a1a19', foreground: '#e8e6dc', cursor: '#d97757', selectionBackground: '#4a4844' },
  },
  'claude-light': {
    label: 'Claude Light', dark: false,
    ui: { bg: '#faf9f5', panel: '#f0eee6', text: '#29261b', muted: '#73726c', line: '#dedcd1',
      accent: '#c96442', user: '#ebe8dd', code: '#f3f1ea', ok: '#4d7c3a', err: '#b9412f' },
    term: { background: '#f3f1ea', foreground: '#29261b', cursor: '#c96442', selectionBackground: '#d9d4c3' },
  },
  midnight: {
    label: 'Midnight', dark: true,
    ui: { bg: '#0f1420', panel: '#0b0f18', text: '#d6deeb', muted: '#7f8ba3', line: '#1f2a3d',
      accent: '#82aaff', user: '#1a2335', code: '#0b0f18', ok: '#addb67', err: '#ef5350' },
    term: { background: '#0b0f18', foreground: '#d6deeb', cursor: '#82aaff', selectionBackground: '#1d3b53' },
  },
  solarized: {
    label: 'Solarized Dark', dark: true,
    ui: { bg: '#002b36', panel: '#00252f', text: '#a3b1b1', muted: '#657b83', line: '#0d4150',
      accent: '#b58900', user: '#073642', code: '#00212b', ok: '#859900', err: '#dc322f' },
    term: { background: '#00212b', foreground: '#a3b1b1', cursor: '#b58900', selectionBackground: '#174652' },
  },
  gruvbox: {
    label: 'Gruvbox', dark: true,
    ui: { bg: '#282828', panel: '#1d2021', text: '#ebdbb2', muted: '#a89984', line: '#3c3836',
      accent: '#fe8019', user: '#32302f', code: '#1d2021', ok: '#b8bb26', err: '#fb4934' },
    term: { background: '#1d2021', foreground: '#ebdbb2', cursor: '#fe8019', selectionBackground: '#504945' },
  },
  forest: {
    label: 'Forest', dark: true,
    ui: { bg: '#1b2420', panel: '#151c19', text: '#dfe8df', muted: '#8fa396', line: '#2c3a33',
      accent: '#7ec699', user: '#243029', code: '#131916', ok: '#a6d189', err: '#e78284' },
    term: { background: '#131916', foreground: '#dfe8df', cursor: '#7ec699', selectionBackground: '#33463c' },
  },
  synthwave: {
    label: 'Synthwave', dark: true,
    ui: { bg: '#1e1631', panel: '#170f28', text: '#f4eeff', muted: '#a59bc4', line: '#34295a',
      accent: '#ff4fd8', user: '#2a1f47', code: '#140c24', ok: '#72f1b8', err: '#fe4450' },
    term: { background: '#140c24', foreground: '#f4eeff', cursor: '#ff4fd8', selectionBackground: '#3d2f66' },
  },
  paper: {
    label: 'Paper (high contrast)', dark: false,
    ui: { bg: '#ffffff', panel: '#f2f2f2', text: '#111111', muted: '#555555', line: '#d0d0d0',
      accent: '#0057d9', user: '#eef3fb', code: '#f6f6f6', ok: '#1a7f37', err: '#cf222e' },
    term: { background: '#fbfbfb', foreground: '#111111', cursor: '#0057d9', selectionBackground: '#cfe0fb' },
  },
  'tokyo-night': {
    label: 'Tokyo Night', dark: true,
    ui: { bg: '#1a1b26', panel: '#16161e', text: '#c0caf5', muted: '#7982a9', line: '#292e42',
      accent: '#7aa2f7', user: '#24283b', code: '#16161e', ok: '#9ece6a', err: '#f7768e' },
    term: { background: '#16161e', foreground: '#c0caf5', cursor: '#7aa2f7', selectionBackground: '#283457',
      ...ansi('#15161e #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #a9b1d6 #414868 #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #c0caf5') },
  },
  'tokyo-storm': {
    label: 'Tokyo Night Storm', dark: true,
    ui: { bg: '#24283b', panel: '#1f2335', text: '#c0caf5', muted: '#8b93bd', line: '#3b4261',
      accent: '#7aa2f7', user: '#2f354d', code: '#1f2335', ok: '#9ece6a', err: '#f7768e' },
    term: { background: '#1f2335', foreground: '#c0caf5', cursor: '#7aa2f7', selectionBackground: '#2e3c64',
      ...ansi('#1d202f #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #a9b1d6 #414868 #f7768e #9ece6a #e0af68 #7aa2f7 #bb9af7 #7dcfff #c0caf5') },
  },
  'catppuccin-mocha': {
    label: 'Catppuccin Mocha', dark: true,
    ui: { bg: '#1e1e2e', panel: '#181825', text: '#cdd6f4', muted: '#a6adc8', line: '#313244',
      accent: '#cba6f7', user: '#313244', code: '#11111b', ok: '#a6e3a1', err: '#f38ba8' },
    term: { background: '#181825', foreground: '#cdd6f4', cursor: '#f5e0dc', selectionBackground: '#45475a',
      ...ansi('#45475a #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #bac2de #585b70 #f38ba8 #a6e3a1 #f9e2af #89b4fa #f5c2e7 #94e2d5 #a6adc8') },
  },
  dracula: {
    label: 'Dracula', dark: true,
    ui: { bg: '#282a36', panel: '#21222c', text: '#f8f8f2', muted: '#9aa5ce', line: '#44475a',
      accent: '#bd93f9', user: '#343746', code: '#1e1f29', ok: '#50fa7b', err: '#ff5555' },
    term: { background: '#1e1f29', foreground: '#f8f8f2', cursor: '#bd93f9', selectionBackground: '#44475a',
      ...ansi('#21222c #ff5555 #50fa7b #f1fa8c #bd93f9 #ff79c6 #8be9fd #f8f8f2 #6272a4 #ff6e6e #69ff94 #ffffa5 #d6acff #ff92df #a4ffff #ffffff') },
  },
  nord: {
    label: 'Nord', dark: true,
    ui: { bg: '#2e3440', panel: '#272c36', text: '#e5e9f0', muted: '#9aa5b8', line: '#3b4252',
      accent: '#88c0d0', user: '#3b4252', code: '#272c36', ok: '#a3be8c', err: '#bf616a' },
    term: { background: '#272c36', foreground: '#d8dee9', cursor: '#88c0d0', selectionBackground: '#434c5e',
      ...ansi('#3b4252 #bf616a #a3be8c #ebcb8b #81a1c1 #b48ead #88c0d0 #e5e9f0 #4c566a #bf616a #a3be8c #ebcb8b #81a1c1 #b48ead #8fbcbb #eceff4') },
  },
  'one-dark': {
    label: 'One Dark', dark: true,
    ui: { bg: '#282c34', panel: '#21252b', text: '#abb2bf', muted: '#8f96a3', line: '#3e4451',
      accent: '#61afef', user: '#2f343d', code: '#21252b', ok: '#98c379', err: '#e06c75' },
    term: { background: '#21252b', foreground: '#abb2bf', cursor: '#528bff', selectionBackground: '#3e4451',
      ...ansi('#3f4451 #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #abb2bf #5c6370 #e06c75 #98c379 #e5c07b #61afef #c678dd #56b6c2 #ffffff') },
  },
  'rose-pine': {
    label: 'Rosé Pine', dark: true,
    ui: { bg: '#191724', panel: '#1f1d2e', text: '#e0def4', muted: '#908caa', line: '#26233a',
      accent: '#c4a7e7', user: '#26233a', code: '#16141f', ok: '#9ccfd8', err: '#eb6f92' },
    term: { background: '#16141f', foreground: '#e0def4', cursor: '#ebbcba', selectionBackground: '#403d52',
      ...ansi('#26233a #eb6f92 #31748f #f6c177 #9ccfd8 #c4a7e7 #ebbcba #e0def4 #6e6a86 #eb6f92 #31748f #f6c177 #9ccfd8 #c4a7e7 #ebbcba #e0def4') },
  },
  'github-dark': {
    label: 'GitHub Dark', dark: true,
    ui: { bg: '#0d1117', panel: '#010409', text: '#e6edf3', muted: '#8b949e', line: '#30363d',
      accent: '#58a6ff', user: '#161b22', code: '#010409', ok: '#3fb950', err: '#f85149' },
    term: { background: '#010409', foreground: '#e6edf3', cursor: '#58a6ff', selectionBackground: '#264f78',
      ...ansi('#484f58 #ff7b72 #3fb950 #d29922 #58a6ff #bc8cff #39c5cf #b1bac4 #6e7681 #ffa198 #56d364 #e3b341 #79c0ff #d2a8ff #56d4dd #ffffff') },
  },
  monokai: {
    label: 'Monokai', dark: true,
    ui: { bg: '#272822', panel: '#1e1f1c', text: '#f8f8f2', muted: '#a59f85', line: '#3e3d32',
      accent: '#a6e22e', user: '#34352d', code: '#1e1f1c', ok: '#a6e22e', err: '#f92672' },
    term: { background: '#1e1f1c', foreground: '#f8f8f2', cursor: '#f8f8f0', selectionBackground: '#49483e',
      ...ansi('#272822 #f92672 #a6e22e #e6db74 #66d9ef #ae81ff #a1efe4 #f8f8f2 #75715e #f92672 #a6e22e #e6db74 #66d9ef #ae81ff #a1efe4 #f9f8f5') },
  },
  // Monokai exactly, except the accent: sky blue, so headings and links differ from "ok" green.
  'super-ui': {
    label: 'Super UI', dark: true,
    ui: { bg: '#272822', panel: '#1e1f1c', text: '#f8f8f2', muted: '#a59f85', line: '#3e3d32',
      accent: '#8cb4ff', user: '#34352d', code: '#1e1f1c', ok: '#a6e22e', err: '#f92672' },
    term: { background: '#1e1f1c', foreground: '#f8f8f2', cursor: '#f8f8f0', selectionBackground: '#49483e',
      ...ansi('#272822 #f92672 #a6e22e #e6db74 #66d9ef #ae81ff #a1efe4 #f8f8f2 #75715e #f92672 #a6e22e #e6db74 #66d9ef #ae81ff #a1efe4 #f9f8f5') },
  },
  everforest: {
    label: 'Everforest', dark: true,
    ui: { bg: '#2d353b', panel: '#232a2e', text: '#d3c6aa', muted: '#9da9a0', line: '#3d484d',
      accent: '#a7c080', user: '#343f44', code: '#232a2e', ok: '#a7c080', err: '#e67e80' },
    term: { background: '#232a2e', foreground: '#d3c6aa', cursor: '#a7c080', selectionBackground: '#475258',
      ...ansi('#343f44 #e67e80 #a7c080 #dbbc7f #7fbbb3 #d699b6 #83c092 #d3c6aa #7a8478 #e67e80 #a7c080 #dbbc7f #7fbbb3 #d699b6 #83c092 #d3c6aa') },
  },
  kanagawa: {
    label: 'Kanagawa', dark: true,
    ui: { bg: '#1f1f28', panel: '#16161d', text: '#dcd7ba', muted: '#9a9889', line: '#2a2a37',
      accent: '#7e9cd8', user: '#2a2a37', code: '#16161d', ok: '#98bb6c', err: '#e46876' },
    term: { background: '#16161d', foreground: '#dcd7ba', cursor: '#c8c093', selectionBackground: '#2d4f67',
      ...ansi('#16161d #c34043 #76946a #c0a36e #7e9cd8 #957fb8 #6a9589 #c8c093 #727169 #e82424 #98bb6c #e6c384 #7fb4ca #938aa9 #7aa89f #dcd7ba') },
  },
  'tokyo-day': {
    label: 'Tokyo Night Day', dark: false,
    ui: { bg: '#e1e2e7', panel: '#d0d5e3', text: '#3760bf', muted: '#4f5b8c', line: '#c4c8da',
      accent: '#2e7de9', user: '#d5d9e8', code: '#e9e9ec', ok: '#587539', err: '#f52a65' },
    term: { background: '#e9e9ec', foreground: '#3760bf', cursor: '#2e7de9', selectionBackground: '#b7c1e3',
      ...ansi('#343b58 #f52a65 #587539 #8c6c3e #2e7de9 #9854f1 #007197 #6172b0 #a1a6c5 #f52a65 #587539 #8c6c3e #2e7de9 #9854f1 #007197 #3760bf') },
  },
  'catppuccin-latte': {
    label: 'Catppuccin Latte', dark: false,
    ui: { bg: '#eff1f5', panel: '#e6e9ef', text: '#4c4f69', muted: '#6c6f85', line: '#ccd0da',
      accent: '#8839ef', user: '#dce0e8', code: '#e6e9ef', ok: '#40a02b', err: '#d20f39' },
    term: { background: '#e6e9ef', foreground: '#4c4f69', cursor: '#dc8a78', selectionBackground: '#bcc0cc',
      ...ansi('#5c5f77 #d20f39 #40a02b #df8e1d #1e66f5 #ea76cb #179299 #acb0be #6c6f85 #d20f39 #40a02b #df8e1d #1e66f5 #ea76cb #179299 #bcc0cc') },
  },
  'rose-pine-dawn': {
    label: 'Rosé Pine Dawn', dark: false,
    ui: { bg: '#faf4ed', panel: '#f2e9e1', text: '#575279', muted: '#797593', line: '#dfdad9',
      accent: '#907aa9', user: '#f2e9e1', code: '#fffaf3', ok: '#286983', err: '#b4637a' },
    term: { background: '#fffaf3', foreground: '#575279', cursor: '#d7827e', selectionBackground: '#dfdad9',
      ...ansi('#575279 #b4637a #286983 #ea9d34 #56949f #907aa9 #d7827e #9893a5 #797593 #b4637a #286983 #ea9d34 #56949f #907aa9 #d7827e #cecacd') },
  },
  'github-light': {
    label: 'GitHub Light', dark: false,
    ui: { bg: '#ffffff', panel: '#f6f8fa', text: '#1f2328', muted: '#656d76', line: '#d0d7de',
      accent: '#0969da', user: '#f6f8fa', code: '#f6f8fa', ok: '#1a7f37', err: '#cf222e' },
    term: { background: '#f6f8fa', foreground: '#1f2328', cursor: '#0969da', selectionBackground: '#b6d6fd',
      ...ansi('#24292f #cf222e #116329 #4d2d00 #0969da #8250df #1b7c83 #6e7781 #57606a #a40e26 #1a7f37 #633c01 #218bff #a475f9 #3192aa #8c959f') },
  },
  'solarized-light': {
    label: 'Solarized Light', dark: false,
    ui: { bg: '#fdf6e3', panel: '#eee8d5', text: '#586e75', muted: '#657b83', line: '#ddd6c1',
      accent: '#268bd2', user: '#eee8d5', code: '#f5efdc', ok: '#859900', err: '#dc322f' },
    term: { background: '#f5efdc', foreground: '#586e75', cursor: '#268bd2', selectionBackground: '#e0dac6',
      ...ansi('#073642 #dc322f #859900 #b58900 #268bd2 #d33682 #2aa198 #93a1a1 #586e75 #cb4b16 #859900 #b58900 #268bd2 #6c71c4 #2aa198 #839496') },
  },
  'gruvbox-light': {
    label: 'Gruvbox Light', dark: false,
    ui: { bg: '#fbf1c7', panel: '#ebdbb2', text: '#3c3836', muted: '#7c6f64', line: '#d5c4a1',
      accent: '#af3a03', user: '#ebdbb2', code: '#f2e5bc', ok: '#79740e', err: '#9d0006' },
    term: { background: '#f2e5bc', foreground: '#3c3836', cursor: '#af3a03', selectionBackground: '#d5c4a1',
      ...ansi('#3c3836 #cc241d #98971a #d79921 #458588 #b16286 #689d6a #a89984 #7c6f64 #9d0006 #79740e #b57614 #076678 #8f3f71 #427b58 #928374') },
  },
};

export const DEFAULT_THEME = 'super-ui';

export function applyTheme(name, terms) {
  const t = THEMES[name] ?? THEMES[DEFAULT_THEME];
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(t.ui)) root.setProperty(`--${k}`, v);
  // Inline code (file names, commands) takes the blue Claude Code itself prints them in, which is the same in every terminal theme.
  root.setProperty('--inline', t.dark ? '#b1b9f9' : '#5769f7');
  // The agents' marks (✳ Claude, ◆ Antigravity, ⬡ Codex) take the theme's own orange-ish, blue and green where
  // it has a terminal palette; a theme without one gets the app's own three.
  const claudeTheme = name.startsWith('claude');
  root.setProperty('--agent-claude', claudeTheme ? t.ui.accent : t.term.yellow ?? (t.dark ? '#d97757' : '#c96442'));
  root.setProperty('--agent-agy', t.term.blue ?? (t.dark ? '#6ea8fe' : '#2f6fd6'));
  root.setProperty('--agent-codex', t.term.green ?? t.ui.ok);
  document.documentElement.dataset.mode = t.dark ? 'dark' : 'light';
  document.getElementById('hljs-css').href = t.dark ? '/vendor/hljs-dark.css' : '/vendor/hljs-light.css';
  for (const term of terms) term.options.theme = t.term;
  return t;
}
