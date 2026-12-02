import { useEffect, useState } from 'react';
import {
  readWorkspaceValue,
  writeWorkspaceValue,
  watchWorkspaceValue,
} from '@/lib/browser/workspace-storage';
import { favoriteTeamCatalog } from '@/features/scores/team-names';
export const WIDGET_PREFERENCES_KEY = 'altAir.workspace.widget-preferences.v1';
export const EXTRA_RATES_KEY = 'altAir.workspace.extra-rates.v1';
export function parseExtraRates(value: unknown): string[] {
  return Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (id): id is string => typeof id === 'string' && /^[a-z0-9_]{1,60}$/.test(id),
          ),
        ),
      ].slice(0, 500)
    : [];
}
export async function readExtraRates() {
  return parseExtraRates(await readWorkspaceValue(EXTRA_RATES_KEY));
}
export async function saveExtraRates(ids: string[]) {
  await writeWorkspaceValue(EXTRA_RATES_KEY, parseExtraRates(ids));
}
export function parseFavoriteTeams(value: unknown): string[] {
  return Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (id): id is string =>
              typeof id === 'string' && favoriteTeamCatalog.some((team) => team.id === id),
          ),
        ),
      ]
    : [];
}
export async function readFavoriteTeams() {
  return parseFavoriteTeams(await readWorkspaceValue(WIDGET_PREFERENCES_KEY));
}
export async function saveFavoriteTeams(teams: string[]) {
  await writeWorkspaceValue(WIDGET_PREFERENCES_KEY, parseFavoriteTeams(teams));
}
export function useFavoriteTeams() {
  const [teams, setTeams] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    let revision = 0;
    const load = () => {
      const current = ++revision;
      void readFavoriteTeams()
        .then((value) => {
          if (alive && current === revision) setTeams(value);
        })
        .catch(() => {});
    };
    load();
    const stop = watchWorkspaceValue(WIDGET_PREFERENCES_KEY, load);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  return teams;
}
