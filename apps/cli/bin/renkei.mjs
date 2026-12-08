#!/usr/bin/env node
// The `renkei` command: runs the CLI's TypeScript as it is, through tsx.
import { register } from 'tsx/esm/api';

register();
await import('../src/main.ts');
