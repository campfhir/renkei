import type { CoachMarkTour } from '../types';

/** The first things a newcomer sees: the shell, where everything is, and the keyboard. */
export const GETTING_STARTED_TOURS: CoachMarkTour[] = [
  {
    id: 'welcome',
    area: 'Getting started',
    version: 1,
    title: 'Welcome to Renkei',
    description: 'A first look around: your home, the menu, chat, and where your settings live.',
    startPath: '/',
    autoStart: true,
    requires: ['home-feed'],
    audience: 'everyone',
    steps: [
      {
        id: 'intro',
        title: 'Welcome to Renkei',
        body: 'Renkei connects the tools your organization already uses and acts in them as you. This short tour shows you where things are. You can skip it now and replay it any time from your account menu.',
      },
      {
        id: 'feed',
        title: 'Your home',
        target: 'home-feed',
        placement: 'bottom',
        body: 'Twice a day, what needs you is read and put together here: the one thing to do first, what is waiting on you, and your day. The box under it starts a chat about any of it.',
      },
      {
        id: 'workspace',
        title: 'Where you work',
        target: 'nav-workspace',
        placement: 'right',
        needs: ['bots.use', 'library.use'],
        otherwise: { body: 'What you work on is here: the pages your roles open for you.' },
        body: 'Bots are step-by-step helpers you draft yourself. The Library holds what Renkei can read for you: Knowledge to search, Artifacts you upload or chats make, and Files on the shares you have connected.',
      },
      {
        id: 'chat',
        title: 'Your chats',
        target: 'nav-chat',
        placement: 'right',
        needs: ['chat.use'],
        body: 'New chat starts one, and your recent chats are listed here. Spaces group chats; prompt libraries and Memory, what the assistant has learned about you, are in Preferences.',
      },
      {
        id: 'account',
        title: 'Your account menu',
        target: 'nav-account',
        placement: 'bottom',
        needs: ['connectors.use'],
        otherwise: {
          body: 'Notifications and Preferences live behind your avatar, along with Tutorials, where you can replay this tour or start another.',
        },
        body: 'Notifications, Preferences, where your connectors are, and Activity, with your usage, live behind your avatar, along with Tutorials, where you can replay this tour or start another.',
      },
      {
        id: 'done',
        title: 'That is the lay of the land',
        body: 'Other pages have short tours of their own the first time you visit. Find them all under Tutorials in your account menu.',
      },
    ],
  },
  {
    id: 'shortcuts',
    area: 'Getting started',
    version: 1,
    title: 'Keyboard shortcuts',
    description:
      'Search, start a chat, or jump back to a recent chat without leaving the keyboard.',
    startPath: '/',
    autoStart: true,
    // Follows the welcome tour: same page, next in registry order.
    requires: ['home-feed'],
    audience: 'everyone',
    steps: [
      {
        id: 'search',
        title: 'Search from anywhere',
        target: 'nav-search',
        placement: 'bottom',
        body: 'Press {shortcut:search} on any page to search chats, spaces and settings, then use the arrow keys and Enter to open one.',
      },
      {
        id: 'new-chat',
        title: 'Start a chat in a flash',
        body: 'Press {shortcut:new-chat} anywhere you are not typing to open a box for your prompt. Press Enter and a new chat starts with it.',
      },
      {
        id: 'switch-chat',
        title: 'Hop between recent chats',
        body: 'Press {shortcut:switch-chat} to see your recent chats, like an app switcher. Press it again to move down the list, and Enter to open the one you want.',
      },
      {
        id: 'go-to',
        title: 'Jump to any page',
        body: 'Go straight to a page: {shortcut:home} for Home, {shortcut:spaces} for Spaces, {shortcut:artifacts} for Artifacts, {shortcut:code} for Code and {shortcut:preferences} for Preferences. {shortcut:tutorials} opens Tutorials.',
      },
    ],
  },
];
