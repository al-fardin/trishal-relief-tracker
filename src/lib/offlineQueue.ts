import type { LocationPoint } from '../types';
import { api } from './api';

const LOC_KEY = 'trishal_offline_locations_v1';
const SUB_KEY = 'trishal_offline_submissions_v1';

export function getQueuedLocations(): LocationPoint[] {
  try {
    return JSON.parse(localStorage.getItem(LOC_KEY) || '[]');
  } catch {
    return [];
  }
}

export function enqueueLocation(pt: LocationPoint) {
  const list = getQueuedLocations();
  list.push(pt);
  localStorage.setItem(LOC_KEY, JSON.stringify(list));
}

export function getQueuedSubmissions(): Record<string, unknown>[] {
  try {
    return JSON.parse(localStorage.getItem(SUB_KEY) || '[]');
  } catch {
    return [];
  }
}

export function enqueueSubmission(payload: Record<string, unknown>) {
  const list = getQueuedSubmissions();
  list.push({ ...payload, _queuedAt: new Date().toISOString() });
  localStorage.setItem(SUB_KEY, JSON.stringify(list));
}

export async function flushOfflineQueues(): Promise<{ syncedLocations: number; syncedSubmissions: number }> {
  let syncedLocations = 0;
  let syncedSubmissions = 0;

  const locs = getQueuedLocations();
  if (locs.length > 0) {
    try {
      await api.sendLocations(locs);
      localStorage.removeItem(LOC_KEY);
      syncedLocations = locs.length;
    } catch {
      // keep queued until server reachable
    }
  }

  const subs = getQueuedSubmissions();
  if (subs.length > 0) {
    const remaining: Record<string, unknown>[] = [];
    for (const item of subs) {
      try {
        await api.createBeneficiary(item);
        syncedSubmissions++;
      } catch {
        remaining.push(item);
      }
    }
    if (remaining.length === 0) {
      localStorage.removeItem(SUB_KEY);
    } else {
      localStorage.setItem(SUB_KEY, JSON.stringify(remaining));
    }
  }

  return { syncedLocations, syncedSubmissions };
}
