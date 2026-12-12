import { useQuery } from '@tanstack/react-query';
import { types } from '@react-native-documents/picker';
import { api } from '../api';

export type UploadRules = {
  max_upload_size_kb: number;
  allowed_file_types: string[];
  max_image_size_kb: number;
  allowed_image_types: string[];
  max_task_photos_per_log: number;
};

// Used when the server can't be reached or the settings are empty
export const DEFAULT_RULES: UploadRules = {
  max_upload_size_kb: 5120,
  allowed_file_types: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv'],
  max_image_size_kb: 2048,
  allowed_image_types: ['jpg', 'jpeg', 'png'],
  max_task_photos_per_log: 5,
};

const cleanTypes = (v: any, fallback: string[]) => {
  if (!Array.isArray(v)) return fallback;
  const out = Array.from(
    new Set(
      v
        .map(e => String(e).trim().replace(/^\./, '').toLowerCase())
        .filter(Boolean),
    ),
  );
  return out.length ? out : fallback;
};

const cleanNum = (v: any, fallback: number, min = 1) =>
  Number.isFinite(Number(v)) && Number(v) >= min ? Number(v) : fallback;

export const normalizeRules = (raw: any): UploadRules => ({
  max_upload_size_kb: cleanNum(raw?.max_upload_size_kb, DEFAULT_RULES.max_upload_size_kb),
  allowed_file_types: cleanTypes(raw?.allowed_file_types, DEFAULT_RULES.allowed_file_types),
  max_image_size_kb: cleanNum(raw?.max_image_size_kb, DEFAULT_RULES.max_image_size_kb),
  allowed_image_types: cleanTypes(raw?.allowed_image_types, DEFAULT_RULES.allowed_image_types),
  max_task_photos_per_log: cleanNum(raw?.max_task_photos_per_log, DEFAULT_RULES.max_task_photos_per_log, 0),
});

export function useUploadRules() {
  const query = useQuery({
    queryKey: ['upload-rules'],
    queryFn: async () => {
      const res = await api.get('/intern/general-settings');
      return res.data?.data ?? res.data;
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  return {
    rules: normalizeRules(query.data),
    isLoading: query.isLoading,
    isFallback: !query.data,
    refetch: query.refetch,
  };
}

/* ── helpers ─────────────────────────────────────────────────── */
export const formatSize = (kb: number) =>
  kb >= 1024 ? `${Number((kb / 1024).toFixed(1))} MB` : `${kb} KB`;

export const formatTypes = (exts: string[]) =>
  exts.map(e => `.${e.toUpperCase()}`).join(', ');

const MIME_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
};

/** File extension from the name, or from the mime type when the name has none. */
export const extOf = (name?: string | null, mime?: string | null) => {
  const m = name?.match(/\.([a-z0-9]+)$/i);
  if (m) return m[1].toLowerCase();
  return (mime && MIME_EXT[mime.toLowerCase()]) || '';
};

const PICKER: Record<string, string | readonly string[]> = {
  pdf: types.pdf,
  doc: types.doc,
  docx: types.docx,
  xls: types.xls,
  xlsx: types.xlsx,
  csv: types.csv,
  jpg: types.images,
  jpeg: types.images,
  png: types.images,
};

/** Picker filters for the allowed extensions. */
export const pickerTypesFor = (exts: string[]): string[] => {
  const list = Array.from(new Set(exts.flatMap(e => PICKER[e] ?? [])));
  return list.length ? list : [types.allFiles];
};

// Request fields that carry a file or photo covered by the upload rules
const UPLOAD_FIELD = /^(file|files|proof|morning_files|afternoon_files)(\.\d+)?$/;

/** True when the server rejected an upload because of size, type or photo count. */
export const isUploadRuleError = (err: any) => {
  const status = err?.response?.status;
  if (status === 413) return true; // too large for the web server itself
  if (status !== 422) return false;

  const d = err.response.data;
  // Laravel validation errors: match by field, so a long task note
  // ("must not be greater than 1000 characters") is not treated as a file error
  if (d?.errors) return Object.keys(d.errors).some(k => UPLOAD_FIELD.test(k));
  return /photos per time log/i.test(d?.message ?? '');
};

export const uploadErrorMessage = (err: any) => {
  if (err?.response?.status === 413) return 'This file is too large to upload.';
  const d = err?.response?.data;
  const first = (Object.values(d?.errors ?? {}) as any[]).flat()[0];
  return first || d?.message || 'The server did not accept this file.';
};

export type UploadProblem = { title: string; message: string };

type PickedFile = {
  name?: string | null;
  type?: string | null;
  size?: number | null;
};

/**
 * Checks a picked file before it is sent. Returns null when it is fine.
 * Pass maxKb as null to leave the size check to the server.
 */
export const checkFile = (
  file: PickedFile,
  allowed: string[],
  maxKb: number | null,
  kind: 'File' | 'Image' = 'File',
): UploadProblem | null => {
  const ext = extOf(file.name, file.type);
  if (!allowed.includes(ext)) {
    return {
      title: `${kind} Type Not Allowed`,
      message: `${file.name || 'This file'} can't be uploaded. Allowed types: ${formatTypes(allowed)}.`,
    };
  }
  if (maxKb != null && file.size && file.size > maxKb * 1024) {
    return {
      title: `${kind} Too Large`,
      message: `${file.name || 'This file'} is larger than ${formatSize(maxKb)}. Please choose a smaller one.`,
    };
  }
  return null;
};

/** For task photos and other image uploads. */
export const checkImage = (file: PickedFile, rules: UploadRules) =>
  checkFile(file, rules.allowed_image_types, rules.max_image_size_kb, 'Image');