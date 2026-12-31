/**
 * Hand-rolled 24-viewBox stroke icons — the repo carries no icon dependency
 * on purpose. Single-path glyphs keep the map flat; add a path here rather
 * than importing a library.
 */

export const ICONS = {
  play: 'M8 5.5v13l11-6.5z',
  pause: 'M8 5v14M16 5v14',
  pencil: 'M17 3l4 4L8 20l-5 1 1-5zM15 5l4 4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  /** A lidded box — putting a chat away without deleting it. */
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  share: 'M12 3v12M8 7l4-4 4 4M5 11v9h14v-9',
  /** A padlock — something on that cannot be turned off here. */
  lock: 'M6 11h12v10H6zM9 11V7a3 3 0 0 1 6 0v4',
  /** A head and shoulders: a person, their profile. */
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4.5 20.5a7.5 7.5 0 0 1 15 0',
  /** Two heads and shoulders: a team of people. */
  people:
    'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8',
  /** Two stacked sheets — the clipboard/copy verb. */
  copy: 'M9 9h10v11H9zM5 15V4h10',
  chevron: 'M9 6l6 6-6 6',
  chevronLeft: 'M15 6l-6 6 6 6',
  chevronDown: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  step: 'M5 5h14v14H5z',
  branch: 'M12 2v6M12 8c0 3-6 2-6 6v6M12 8c0 3 6 2 6 6v6',
  loop: 'M17 4l3 3-3 3M20 7H9a5 5 0 0 0 0 10h2M7 20l-3-3 3-3M4 17h11',
  /** One arrow most of the way round a circle — read this again, now. */
  refresh: 'M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5',
  group: 'M4 8V5h3M20 8V5h-3M4 16v3h3M20 16v3h-3',
  terminal: 'M6 21V4M6 4h12l-2.5 4L18 12H6',
  /** Two opposing arrows — a change moving from one state to another (admin change requests). */
  changeRequest: 'M7 8h11l-3-3M17 16H6l3 3',
  approval: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 12.5l2.5 2.5 4.5-5.5',
  /** A cross in a circle — it failed; `approval`'s opposite. */
  failed: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 9l6 6M15 9l-6 6',
  /** A chip with legs — "this runs as fixed code, not as a model call". */
  chip: 'M8 8h8v8H8zM9 4v3M15 4v3M9 17v3M15 17v3M4 9h3M4 15h3M17 9h3M17 15h3',
  /** A question in a circle — "this card wants information from you". */
  question: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.7 9.4a2.4 2.4 0 1 1 2.8 2.8v1.4M12 17.2h.01',
  bell: 'M18 16v-5a6 6 0 1 0-12 0v5l-2 3h16zM10 22h4',
  /** Vertical kebab — "more actions on this row". Dots via round linecaps. */
  more: 'M12 5.2h.01M12 12h.01M12 18.8h.01',
  /** The same dots laid flat — the horizontal "more" trigger. */
  moreHorizontal: 'M5.2 12h.01M12 12h.01M18.8 12h.01',
  arrowRight: 'M4 12h14M13 6l6 6-6 6',
  arrowDown: 'M12 4v14M6 13l6 6 6-6',
  arrowUp: 'M12 20V6M6 11l6-6 6 6',
  sparkles:
    'M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6zM18 13l.9 2.1L21 16l-2.1.9L18 19l-.9-2.1L15 16l2.1-.9z',
  search: 'M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM15.5 15.5 21 21',
  /** Arrow leaving a box — opens in the connector / a new tab. */
  externalLink: 'M14 4h6v6M20 4l-9 9M20 14v6H4V4h6',
  /** An empty checkbox — "start selecting". */
  checkbox: 'M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  /** A ticked checkbox — "select everything". */
  checkboxChecked:
    'M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8.5 12l2.5 2.5 4.5-5',
  check: 'M5 12.5l4.5 4.5L19 7',
  /** A hand, thumb up — a reply rated good. */
  thumbUp:
    'M7 10v10M7 10l4-7a2 2 0 0 1 2 2v4h5.2a2 2 0 0 1 2 2.4l-1.3 6a2 2 0 0 1-2 1.6H7M3 10h4v10H3z',
  /** The same hand turned over — a reply rated bad. */
  thumbDown:
    'M17 14V4M17 14l-4 7a2 2 0 0 1-2-2v-4H5.8a2 2 0 0 1-2-2.4l1.3-6a2 2 0 0 1 2-1.6H17M21 14h-4V4h4z',
  /** A ring around a dot — the unread badge, "put it back". */
  unreadDot: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 12h.01',
  folder: 'M3 19V5h6l2 3h10v11z',
  /** A rocket climbing to the upper right: window, two swept fins, speed lines — Deployments. */
  deploy:
    'M18.22 5.78C18.39 8.79 16.8 11.44 14.68 13.56L11.15 17.1L6.9 12.85L10.44 9.32C12.56 7.2 15.21 5.61 18.22 5.78Z' +
    'M14.33 9.67A1.25 1.25 0 1 0 12.56 11.44A1.25 1.25 0 1 0 14.33 9.67Z' +
    'M9.73 10.03C7.61 9.32 5.84 10.38 4.08 12.15L6.9 12.85M13.97 14.27C14.68 16.39 13.62 18.16 11.85 19.92L11.15 17.1' +
    'M9.03 14.97L4.78 19.22M6.2 14.97L4.78 16.39M9.03 17.8L7.61 19.22',
  /** Git, one glyph per verb: for the code tools' calls in a chat. */
  gitClone: 'M4 5h16v14H4zM12 9v6M9 12l3 3 3-3',
  gitCommit: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 12h6M15 12h6',
  gitPush: 'M12 20V8M8 12l4-4 4 4M5 4h14',
  gitPull: 'M12 4v12M8 12l4 4 4-4M5 20h14',
  gitBranch:
    'M6 3v12M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 12c0 4-4 3-12 3',
  gitCheckout: 'M6 3v18M6 9c0 3 3 3 6 3h5M14 9l3 3-3 3',
  gitMerge: 'M6 3v18M6 9c0 4 4 4 9 4M18 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  gitRebase: 'M6 21V9M6 9l-3 3M6 9l3 3M18 3v12M18 15l-3-3M18 15l3-3M9 12h6',
  gitStash: 'M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4',
  gitPullRequest:
    'M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 9v12M6 21a0 0 0 0 0 0 0M18 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 15V9a3 3 0 0 0-3-3h-4M13 3l-3 3 3 3',
  /** A plus over a minus — ±, a diff. */
  diff: 'M12 3.5v9M7.5 8h9M6 19h12',
  folderPlus: 'M3 19V5h6l2 3h10v11zM12 10.5v5M9.5 13h5',
  upload: 'M12 16V4M8 8l4-4 4 4M5 16v4h14v-4',
  download: 'M12 4v12M8 12l4 4 4-4M5 16v4h14v-4',
  /** The chat: a plus for "new", a hamburger for the drawer, and the composer's verbs. */
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 7h16M4 12h16M4 17h16',
  filter: 'M4 5h16l-6.5 8v5l-3 1.5V13z',
  send: 'M4 12l16-8-6 16-2.5-6.5z',
  stop: 'M7 7h10v10H7z',
  paperclip: 'M20 11.5l-8 8a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8',
  /** A four-point spark — thinking, and the prompt libraries. */
  sparkle:
    'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  /** A brain — the model's own reasoning (extended thinking), and the
   *  Memory door. Two lobes and the fissure only: at 14px the finer sulci
   *  of the full glyph smear. */
  brain:
    'M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18ZM12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18ZM15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4',
  /** A wrench — the tools a chat may use. */
  tool: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z',
  /** A packing box, its flaps seamed — folding older messages away, boxed for later. */
  package: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5L12 12l8-4.5M12 12v9M8 5.25l8 4.5',
  /** A bookmark — a note saved to memory. */
  memory: 'M6 3h12v18l-6-4-6 4z',
  /** A circular back-arrow around a clock face — reaching into past chats. */
  history: 'M3 3v5h5M3.05 13a9 9 0 1 0 2.95-7.7L3 8M12 7v5l4 2',
  /** Plain sheet with a folded corner — the fallback file glyph. */
  file: 'M6 21V3h8l4 4v14zM14 3v4h4',
  fileText: 'M6 21V3h8l4 4v14zM14 3v4h4M9 12h6M9 16h6',
  fileSheet: 'M6 21V3h8l4 4v14zM14 3v4h4M9 11h6v7H9zM9 14.5h6M12 11v7',
  fileImage: 'M6 21V3h8l4 4v14zM14 3v4h4M9.5 11h.01M8 17.5l3-3.5 2 2 1.5-1.5 1.5 2',
  /** A picture in its frame — hills under a sun. A generated image's call, where the wrench would be. */
  image: 'M4 5h16v14H4zM4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 17M9 9.5h.01',
  /** The app menu's doors, one glyph each, so a row is known before it is read. */
  /** A house — Home. */
  home: 'M3 11l9-8 9 8v10h-6v-6h-6v6H3z',
  /** A closed book, its ribbon held between the pages at the foot — Knowledge. */
  book: 'M4 15.5v-11A2.5 2.5 0 0 1 6.5 2H20v16h-6M8 18H6.5a2.5 2.5 0 0 1 0-5H20M8 15.5h6M9 15.5v6l2-1.5 2 1.5v-6',
  /** A bot's head, antenna up — Agents. */
  agent:
    'M5 9h14v11H5zM12 9V6M12 6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M9.5 14.5h.01M14.5 14.5h.01M5 13H3v3h2M19 13h2v3h-2',
  /**
   * A round-headed robot with an antenna — a sub-agent: a helper the
   * assistant sent off to work on its own. Drawn to fill the box, so it
   * still reads as a face at the size of a line of text.
   */
  subagent:
    'M7.5 8h9A3.5 3.5 0 0 1 20 11.5v5a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 16.5v-5A3.5 3.5 0 0 1 7.5 8zM12 8V5M12 3.6v.4M9 12.6v2.2M15 12.6v2.2M2 13v2.5M22 13v2.5',
  /**
   * A short list, its first rows ticked and the last still to do — a
   * program working through steps (a tool script), which is neither one
   * tool call nor a helper bot.
   */
  steps: 'M3.5 6l1.5 1.5L8 4.5M3.5 12l1.5 1.5L8 10.5M5.5 18h.01M11.5 6H20M11.5 12H20M11.5 18H20',
  /** A warning triangle — something behind the chat failed and has not been looked at. */
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  /** A crescent moon — a chat asleep until a set time. */
  moon: 'M20.5 13.5A8.5 8.5 0 1 1 10.5 3.5a6.6 6.6 0 0 0 10 10z',
  /** A round speech bubble — an ordinary chat, and the Chat door. */
  chat: 'M7.9 20A9 9 0 1 0 4 16.1L2 22z',
  /** A ghost with a wavy hem — a temporary chat: no memories, gone after a quiet day. */
  ghost:
    'M5 21V11a7 7 0 0 1 14 0v10l-2.33-2-2.34 2-2.33-2-2.33 2-2.34-2zM9.5 10.5h.01M14.5 10.5h.01',
  /** Three sheets fanned out — the SharePoint sites an organization indexes. */
  pages: 'M4 8h11v13H4zM7 8V5h11v13h-3M10 5V2h11v13h-3',
  /** A flag on its pole — a project, and a milestone on its plan. */
  flag: 'M5 21V4M5 4h13l-2.5 4.5L18 13H5',
  /** A planet with a ring — a space, a chat in one, and the Spaces door. */
  planet: 'M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM18.5 7.5A10 3.2 -20 1 1 4.1 12.7',
  /** A screen on its stand — a code space on the person's own machine, and its chats. */
  computer: 'M3 5h18v11H3zM8 20h8M12 16v4',
  /** Angle brackets around a slash — a chat in a code space, and the Code door. */
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16',
  /** A square speech bubble with lines of text — the Prompt libraries door. */
  promptLibrary: 'M4 4h16v12h-9l-4 4v-4H4zM8 8h8M8 12h5',
  /** The account menu's rows. */
  /** Three sliders — Preferences. */
  sliders: 'M4 7h16M4 12h16M4 17h16M15 5v4M9 10v4M13 15v4',
  /** A puzzle piece, a tab on top and one on the side — a pipeline's building blocks. */
  puzzle: 'M4 8h3.5a2.5 2.5 0 1 1 5 0H16v3.5a2.5 2.5 0 1 1 0 5V20H4z',
  /** A plug — Connectors. */
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  /** A table of rows and a column — Microsoft Fabric's workspaces and lakehouses. */
  dataTable: 'M4 5h16v14H4zM4 10h16M4 15h16M10 10v9',
  /** Stacked layers — Batch jobs. */
  layers: 'M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4',
  /** Bars — My usage. */
  chart: 'M4 20h16M7 17v-6M12 17V5M17 17v-3',
  /** A pulse line — Activity. */
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  /** A building — the Organization console. */
  building: 'M3 21h18M5 21V4h9v17M14 10h5v11M8 8h2M8 12h2M8 16h2',
  /** An i in a circle — About. */
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  /** An arrow leaving a door — Sign out. */
  signOut: 'M10 4H5v16h5M14 8l4 4-4 4M8 12h10',
  /** A light bulb — the Tutorials door: the coach marks that explain a page. */
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.4c.7.6 1 1.5 1 2.6h6c0-1.1.3-2 1-2.6A6 6 0 0 0 12 3z',
  /** A speaker with waves — replies read aloud, and the voice menu. */
  speaker: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10',
  /** The same speaker, struck through — reading stopped. */
  speakerOff: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 10l4 4M20 10l-4 4',
  /** A microphone — voice mode, listening. */
  microphone:
    'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6',
  /** The microphone, struck through — muted. */
  microphoneOff:
    'M15 9.5V6a3 3 0 0 0-5.5-1.6M9 9v3a3 3 0 0 0 5.1 2.1M6 11a6 6 0 0 0 9.4 5M18 11a6 6 0 0 1-.6 2.6M12 17v4M9 21h6M4 4l16 16',
  /** A sound wave — the voice speaking. */
  waveform: 'M5 10.5v3M8.5 7.5v9M12 5v14M15.5 8v8M19 10v4',
  /** Four corners pointing out — open full screen. */
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  /** A magnifier with a plus — zoom in. */
  zoomIn: 'M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM15.5 15.5 21 21M10.5 8v5M8 10.5h5',
  /** A magnifier with a minus — zoom out. */
  zoomOut: 'M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM15.5 15.5 21 21M8 10.5h5',
  /** An open hand — drag the view around. */
  hand: 'M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-.5a5 5 0 0 1-4-2L3.6 15a1.5 1.5 0 0 1 2.3-1.9L8 15',
  /** A browser window — a mockup of a screen. */
  mockup: 'M3 5h18v14H3zM3 9h18M6 7h.01M9 7h.01',
  // Preferences' Appearance section.
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5',
  // A tool blocked in one chat (the chat's Tool permissions dialog, the permission card).
  ban: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8',
  // Allowed everywhere ("Always allow"): two overlapping ticks.
  doubleCheck: 'M2 12.5l4.5 4.5L16 7.5M9 14.5l2.5 2.5L21 7.5',
  // Blocked everywhere: a raised palm, drawn solid (<Icon solid>); `hand` above is the pan cursor.
  stopHand:
    'M8.4 4.4a1.3 1.3 0 0 1 2.6 0v6.1h.3V2.9a1.3 1.3 0 0 1 2.6 0v7.6h.3V4a1.3 1.3 0 0 1 2.6 0v6.9h.3V6.6a1.3 1.3 0 0 1 2.6 0v8.1c0 4-3.1 7.3-7 7.3h-.6c-2 0-3.8-.9-5-2.5l-3.4-4.6a1.4 1.4 0 0 1 2.1-1.8l2.6 2.4z',
  // Take a decision back.
  undo: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  // Preferences' Tool permissions section.
  shield: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z',
};

export type IconName = keyof typeof ICONS;

export function Icon({
  path,
  className,
  strokeWidth = 1.8,
  solid = false,
}: {
  path: string;
  className?: string;
  strokeWidth?: number;
  /** Fill the shape instead of stroking it (a glyph drawn as a filled outline, like `hand`). */
  solid?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={solid ? 'currentColor' : 'none'}
      stroke={solid ? 'none' : 'currentColor'}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ?? 'h-4 w-4'}
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
