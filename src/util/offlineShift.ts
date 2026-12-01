import { useEffect, useState } from 'react';
import { DeviceEventEmitter } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ReactNativeBlobUtil from 'react-native-blob-util';
import NetInfo from '@react-native-community/netinfo';
import { api } from './api';

const FS = ReactNativeBlobUtil.fs;

const ACTIVE_KEY = '@offline_active_shift'; // shift in progress
const DONE_KEY = '@offline_shifts'; // finished shifts waiting for upload
const CHANGED = 'offline_shift_changed';

export type TaskSession = 'morning' | 'afternoon';
export type OfflinePhoto = { uri: string; name: string; type: string };
export type OfflineTask = {
  note: string | null;
  photos: OfflinePhoto[];
  at: string;
};

export interface OfflineShift {
  id: string;
  time_in: string;
  time_in_image: string;
  break_out: string | null;
  break_in: string | null;
  time_out: string | null;
  time_out_image?: string | null; // face photo taken at time out (none when auto-closed)
  auto_closed?: boolean; // closed by the app because the intern forgot to time out
  upload_attempted?: boolean; // the server may already have it, so it can't be edited
  morning: OfflineTask | null;
  afternoon: OfflineTask | null;
}

const emit = () => DeviceEventEmitter.emit(CHANGED);

const toPath = (uri: string) => decodeURI(uri.replace(/^file:\/\//, ''));

// Camera/picker files sit in the cache dir and can be wiped, so copy them somewhere permanent
export const persistFile = async (uri: string, ext = 'jpg') => {
  const dest = `${FS.dirs.DocumentDir}/offline_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 8)}.${ext}`;
  await FS.cp(toPath(uri), dest);
  return `file://${dest}`;
};

const removeFile = (uri?: string | null) => {
  if (uri) FS.unlink(toPath(uri)).catch(() => {});
};

const read = async <T,>(key: string, fallback: T): Promise<T> => {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

// Changes to the finished shifts run one at a time, so a replacement and an
// upload can't overwrite each other
let doneQueue: Promise<unknown> = Promise.resolve();
const withDoneLock = <T,>(task: () => Promise<T>): Promise<T> => {
  const run = doneQueue.then(task, task);
  doneQueue = run.catch(() => {});
  return run;
};

const writeDone = (shifts: OfflineShift[]) =>
  AsyncStorage.setItem(DONE_KEY, JSON.stringify(shifts));

export const getActiveShift = () => read<OfflineShift | null>(ACTIVE_KEY, null);
export const getOfflineShifts = () => read<OfflineShift[]>(DONE_KEY, []);

// Same rule as the server: before break in = morning, after = afternoon
export const currentSession = (s: OfflineShift): TaskSession =>
  s.break_in ? 'afternoon' : 'morning';

// Time in needs a photo (checked against the face profile when the shift uploads)
export const startOfflineShift = async (c: {
  image: string | null;
  timestamp: string;
}) => {
  if (await getActiveShift())
    throw new Error('You already have an offline shift in progress.');
  if (!c.image) throw new Error('A photo is required to time in.');
  const shift: OfflineShift = {
    id: `${Date.now()}`,
    time_in: c.timestamp,
    time_in_image: await persistFile(c.image),
    break_out: null,
    break_in: null,
    time_out: null,
    time_out_image: null,
    morning: null,
    afternoon: null,
  };
  await AsyncStorage.setItem(ACTIVE_KEY, JSON.stringify(shift));
  emit();
};

export const recordOfflineBreak = async (
  action: 'break_out' | 'break_in',
  timestamp: string,
) => {
  const s = await getActiveShift();
  if (!s) throw new Error('No offline shift in progress.');
  if (action === 'break_out') s.break_out = timestamp;
  else s.break_in = timestamp;
  await AsyncStorage.setItem(ACTIVE_KEY, JSON.stringify(s));
  emit();
};

export const saveOfflineTask = async (
  session: TaskSession,
  note: string | null,
  photos: OfflinePhoto[],
) => {
  const s = await getActiveShift();
  if (!s) throw new Error('No offline shift in progress.');
  if (s[session])
    throw new Error(`You've already saved your ${session} task note.`);
  const saved = await Promise.all(
    photos.map(async p => ({
      ...p,
      uri: await persistFile(p.uri, p.name?.split('.').pop() || 'jpg'),
    })),
  );
  s[session] = { note, photos: saved, at: new Date().toISOString() };
  await AsyncStorage.setItem(ACTIVE_KEY, JSON.stringify(s));
  emit();
};

// Time out: a manual time out needs a face photo. An auto-closed shift (forgot to
// time out) has none. Closes the shift and moves it to the "waiting for upload" array.
export const finishOfflineShift = async (c: {
  timestamp: string;
  auto?: boolean;
  image?: string | null;
}) => {
  const s = await getActiveShift();
  if (!s) throw new Error('No offline shift in progress.');
  if (!c.auto && !c.image) throw new Error('A photo is required to time out.');

  s.time_out = c.timestamp;
  s.auto_closed = Boolean(c.auto);
  s.time_out_image = c.image ? await persistFile(c.image) : null;

  await withDoneLock(async () => {
    await writeDone([...(await getOfflineShifts()), s]);
  });
  await AsyncStorage.removeItem(ACTIVE_KEY);
  emit();
};

const isToday = (iso: string) =>
  new Date(iso).toDateString() === new Date().toDateString();

const latestToday = (done: OfflineShift[]) =>
  done
    .filter(s => isToday(s.time_in))
    .sort((a, b) => Date.parse(a.time_in) - Date.parse(b.time_in))
    .pop() ?? null;

const canEditTimeOut = (s: OfflineShift) =>
  Boolean(s.time_out) &&
  !s.auto_closed && // auto-closed shifts are never editable
  !s.upload_attempted &&
  // Closed while still on break: replacing would count the break as work
  !(s.break_out && !s.break_in);

/** Today's finished shift on this device, if its time out can still be replaced. */
export const findReplaceableShift = (done: OfflineShift[]) => {
  const s = latestToday(done);
  return s && canEditTimeOut(s) ? s : null;
};

export const replaceOfflineTimeOut = async (c: {
  id: string;
  timestamp: string;
  image: string | null;
}) => {
  if (!c.image) throw new Error('A photo is required to time out.');
  const photo = await persistFile(c.image);
  let oldPhoto: string | null | undefined;

  try {
    await withDoneLock(async () => {
      const done = await getOfflineShifts();
      // Checked again here, in case it changed while the camera was open
      const s = findReplaceableShift(done);
      if (!s || s.id !== c.id)
        throw new Error("This time out can't be changed anymore.");
      if (Date.parse(c.timestamp) <= Date.parse(s.time_out as string))
        throw new Error('A newer time out is already saved.');

      oldPhoto = s.time_out_image;
      s.time_out = c.timestamp;
      s.time_out_image = photo;
      await writeDone(done);
    });
  } catch (e) {
    removeFile(photo);
    throw e;
  }

  removeFile(oldPhoto);
  emit();
};

// "09:00" or "09:00 AM" on the same calendar day as `base`
const timeOnDate = (value: string, base: Date): Date | null => {
  const m = value.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const mer = m[3]?.toUpperCase();
  if (mer === 'PM' && h < 12) h += 12;
  if (mer === 'AM' && h === 12) h = 0;
  const d = new Date(base);
  d.setHours(h, min, 0, 0);
  return d;
};

/**
 * If an offline shift is still open past the scheduled time out of the day it
 * started, close it AT the scheduled time out. Returns true if it closed one.
 */
export const autoCloseOfflineShiftIfDue = async (
  scheduleTimeOut?: string | null,
): Promise<boolean> => {
  const s = await getActiveShift();
  if (!s || !scheduleTimeOut) return false;

  const timeIn = new Date(s.time_in);

  // Due moment: scheduled time out on the day the shift started
  const dueAt = timeOnDate(scheduleTimeOut, timeIn);
  if (!dueAt) return false;

  // Same guard as the backend: never due at/before time in (overnight shifts)
  if (dueAt.getTime() <= timeIn.getTime()) {
    dueAt.setDate(dueAt.getDate() + 1);
  }

  // Not due yet: leave it open so the intern can still time out normally
  if (Date.now() < dueAt.getTime()) return false;

  // Never close earlier than the last recorded punch
  const punches = [s.time_in, s.break_out, s.break_in]
    .filter(Boolean)
    .map(t => new Date(t as string).getTime());
  const closeAt = new Date(Math.max(dueAt.getTime(), ...punches));

  // Auto-close has no time out photo
  await finishOfflineShift({ timestamp: closeAt.toISOString(), auto: true });
  return true;
};

export const deleteOfflineShift = async (id: string) => {
  const target = await withDoneLock(async () => {
    const done = await getOfflineShifts();
    await writeDone(done.filter(s => s.id !== id));
    return done.find(s => s.id === id);
  });
  if (target) {
    removeFile(target.time_in_image);
    removeFile(target.time_out_image);
    [target.morning, target.afternoon].forEach(t =>
      t?.photos.forEach(p => removeFile(p.uri)),
    );
  }
  emit();
};

// Sets or clears the "may already be on the server" mark. Returns the saved shift
// as it was before the change, or null if it is no longer on this device.
const setUploadAttempted = async (id: string, value: boolean) => {
  const before = await withDoneLock(async () => {
    const done = await getOfflineShifts();
    const s = done.find(x => x.id === id);
    if (!s) return null;
    const copy = { ...s };
    s.upload_attempted = value;
    await writeDone(done);
    return copy;
  });
  emit();
  return before;
};

const uploading = new Set<string>();

// Upload one shift. Resolves on success, throws the axios error otherwise.
export const uploadOfflineShift = async (shift: OfflineShift) => {
  // With no connection nothing is sent, so the shift stays editable
  const net = await NetInfo.fetch();
  if (net.isConnected === false || net.isInternetReachable === false) {
    throw new Error('No connection to the server.');
  }
  if (uploading.has(shift.id)) {
    throw Object.assign(new Error('This shift is already uploading.'), {
      code: 'BUSY',
    });
  }
  uploading.add(shift.id);
  try {
    return await sendOfflineShift(shift.id);
  } finally {
    uploading.delete(shift.id);
  }
};

const sendOfflineShift = async (id: string) => {
  // Marked before sending, in case the app closes or the reply gets lost. This
  // also reads the saved copy, because the caller's copy may have an old time out.
  const s = await setUploadAttempted(id, true);
  if (!s) return { message: 'Already uploaded.' };

  const f = new FormData();
  f.append('time_in', s.time_in);
  f.append('time_out', s.time_out as string);
  if (s.break_out) f.append('break_out', s.break_out);
  if (s.break_in) f.append('break_in', s.break_in);
  if (s.auto_closed) f.append('auto_closed', '1');
  f.append('time_in_image', {
    uri: s.time_in_image,
    name: 'time_in.jpg',
    type: 'image/jpeg',
  } as any);

  // Face check on time out (shifts queued by older app versions have none)
  if (s.time_out_image) {
    f.append('time_out_image', {
      uri: s.time_out_image,
      name: 'time_out.jpg',
      type: 'image/jpeg',
    } as any);
  }

  (['morning', 'afternoon'] as const).forEach(k => {
    const t = s[k];
    if (!t) return;
    if (t.note) f.append(`${k}_note`, t.note);
    f.append(`${k}_at`, t.at);
    t.photos.forEach(p => f.append(`${k}_files[]`, p as any));
  });

  try {
    const { data } = await api.post('/intern/time/offline-shift', f, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 90000, // face check plus photos can be slow
    });
    await deleteOfflineShift(s.id);
    return data;
  } catch (e: any) {
    if (e?.response?.status === 409) {
      // already on the server
      await deleteOfflineShift(s.id);
      return { message: 'Already uploaded.' };
    }
    // The server clearly rejected it, so it was not saved and can be edited again.
    // Not after an earlier attempt with no clear answer, which may have saved it.
    const code = e?.response?.status;
    if (code >= 400 && code < 500 && code !== 408 && !s.upload_attempted) {
      await setUploadAttempted(s.id, false);
    }
    throw e;
  }
};

// Upload the whole array, oldest first. Stops if the network drops.
export const uploadAllOfflineShifts = async () => {
  const shifts = await getOfflineShifts();
  let uploaded = 0;
  const failed: { shift: OfflineShift; message: string }[] = [];
  for (const s of shifts) {
    try {
      await uploadOfflineShift(s);
      uploaded++;
    } catch (e: any) {
      if (e?.code === 'BUSY') continue;
      if (!e?.response) {
        failed.push({ shift: s, message: 'No connection to the server.' });
        break;
      }
      failed.push({
        shift: s,
        message: e.response?.data?.message ?? 'Upload failed.',
      });
    }
  }
  return { uploaded, failed };
};

// Merge local shifts into the status shown on the Time Logs screen
const seg = (s: OfflineShift) => ({
  id: null,
  session_period: null,
  task_note: null,
  time_in: s.time_in,
  break_out: s.break_out,
  break_in: s.break_in,
  time_out: s.time_out,
  is_open: !s.time_out,
});

export const applyOfflineShifts = (
  server: any,
  active: OfflineShift | null,
  done: OfflineShift[],
) => {
  if (!server) return server;
  const today = new Date().toDateString();
  const doneToday = done.filter(
    s => new Date(s.time_in).toDateString() === today,
  );
  if (!active && doneToday.length === 0) return server;
  const s = JSON.parse(JSON.stringify(server));
  s.today_segments = [...(s.today_segments ?? []), ...doneToday.map(seg)];
  if (active) s.open_log = seg(active);
  return s;
};

export const useOfflineShifts = () => {
  const [state, setState] = useState<{
    active: OfflineShift | null;
    done: OfflineShift[];
  }>({
    active: null,
    done: [],
  });
  useEffect(() => {
    const load = async () =>
      setState({
        active: await getActiveShift(),
        done: await getOfflineShifts(),
      });
    load();
    const sub = DeviceEventEmitter.addListener(CHANGED, load);
    return () => sub.remove();
  }, []);
  return state;
};