import { redirect } from 'next/navigation';

/**
 * why: Deployments was a section of its own; what a space deploys, and where,
 * is now on each code space's Environments page. Old links land on Code.
 */
export default function MovedToCode(): never {
  redirect('/code');
}
