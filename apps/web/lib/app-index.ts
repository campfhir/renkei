/**
 * why: the list, its keywords and the matching are lib/app-places.ts's. This
 * module only adds each section's icon for the top-bar search, so that one
 * has no need of the icon set.
 */

import { ICONS } from '@/components/icons';
import { APP_PLACE_ENTRIES, matchPlaceEntries, type AppPlaceEntry } from '@/lib/app-places';

export interface AppPlace extends AppPlaceEntry {
  icon: string;
}

const SECTION_ICONS: Record<AppPlaceEntry['section'], string> = {
  Settings: ICONS.sliders,
  Connectors: ICONS.plug,
  Organization: ICONS.building,
};

const withIcon = (place: AppPlaceEntry): AppPlace => ({
  ...place,
  icon: SECTION_ICONS[place.section],
});

export const APP_PLACES: AppPlace[] = APP_PLACE_ENTRIES.map(withIcon);

/**
 * invariant: title matches first. The caller passes the needle already
 * lower-cased.
 */
export function matchPlaces(needle: string, isOperator: boolean): AppPlace[] {
  return matchPlaceEntries(needle, isOperator).map(withIcon);
}
