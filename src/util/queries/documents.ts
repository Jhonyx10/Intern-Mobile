import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { Platform } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';

const MIME_TYPES: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    csv: 'text/csv',
};

export const useDocuments = () => {
    return useQuery({
        queryKey: ['documents'],
        queryFn: async () => {
            const { data } = await api.get('/intern/documents');
            // The screen calls .filter(), so always hand it a plain array
            return Array.isArray(data) ? data : data?.data ?? [];
        },
    });
};

export const useUploadDocument = () => {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ documentId, file }: { documentId: string, file: any }) => {
            const formData = new FormData();
            formData.append('document_id', documentId);

            // Adjust the URI for mobile platforms if needed
            formData.append('file', {
                uri: Platform.OS === 'ios' ? file.uri.replace('file://', '') : file.uri,
                name: file.name || 'document.pdf',
                type: file.type || 'application/octet-stream',
            } as any);

            const { data } = await api.post('/intern/documents/upload', formData, {
                headers: {
                    'Content-Type': 'multipart/form-data',
                },
            });
            return data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['documents'] });
        },
    });
};

// With responseType 'arraybuffer', error bodies arrive as bytes, so
// `err.response.data.message` is unreadable. Decode it into a normal message.
const decodeErrorBody = (err: any): string | undefined => {
    const raw = err?.response?.data;
    if (!raw) return undefined;
    try {
        const bytes = new Uint8Array(raw);
        let text = '';
        for (let i = 0; i < Math.min(bytes.length, 500); i++) {
            text += String.fromCharCode(bytes[i]);
        }
        const parsed = JSON.parse(text);
        return parsed?.message;
    } catch {
        return undefined;
    }
};

// `period` selects a specific past submission for a recurring document
// (e.g. a prior week's report). Omit it to fetch the current/most recent one.
export const downloadDocumentFile = async (documentId: string, period?: string) => {
    let response;
    try {
        response = await api.get(`/intern/documents/download/${documentId}`, {
            params: period ? { period } : undefined,
            responseType: 'arraybuffer',
        });
    } catch (err: any) {
        const message = decodeErrorBody(err);
        if (message) {
            err.message = message;
        }
        throw err;
    }

    const bytes = new Uint8Array(response.data);
    let binary = '';
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
    }

    const base64Data = ReactNativeBlobUtil.base64.encode(binary);

    // Keep the real extension, taken from the filename the server sends
    const disposition = String(response.headers['content-disposition'] ?? '');
    const ext = disposition.match(/\.(pdf|docx|doc|csv)\b/i)?.[1].toLowerCase() ?? 'pdf';

    const { fs } = ReactNativeBlobUtil;
    const suffix = period ? `_${period}` : '';
    const path = `${fs.dirs.CacheDir}/doc_${documentId}${suffix}_${Date.now()}.${ext}`;

    await fs.writeFile(path, base64Data, 'base64');

    return Platform.OS === 'android' ? `file://${path}` : path;
};

// Opens a Word or CSV file in another app on the phone
export const openFile = async (uri: string) => {
    const path = uri.replace('file://', '');
    if (Platform.OS === 'ios') {
        return ReactNativeBlobUtil.ios.openDocument(path);
    }
    const ext = path.split('.').pop() ?? '';
    return ReactNativeBlobUtil.android.actionViewIntent(path, MIME_TYPES[ext] ?? '*/*');
};

export const useCancelSubmission = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (submissionId: number) => {
            const res = await api.delete(`intern/documents/submissions/${submissionId}`);
            return res.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['documents'] });
        },
    });
};