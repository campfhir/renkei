import { after } from 'next/server';

/**
 * Run a task once the response has gone back; outside a request (a worker,
 * a test) there is no response to wait for, and it starts now. The task
 * does its own catching.
 */
export function afterResponse(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void task();
  }
}
