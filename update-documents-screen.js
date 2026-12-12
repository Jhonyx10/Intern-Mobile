// Usage: node update-documents-screen.js path/to/Documents.tsx
const fs = require('fs');

const file = process.argv[2];
if (!file) throw new Error('Pass the path to Documents.tsx');

const original = fs.readFileSync(file, 'utf8');
let src = original.replace(/\r\n/g, '\n');
if (src.includes('PICKER_TYPES')) throw new Error('Already updated.');

// Replaces the first match, and stops without saving if it is not found
function swap(find, replacement) {
  const found = typeof find === 'string' ? src.includes(find) : find.test(src);
  if (!found) throw new Error('Not found, nothing was changed: ' + find);
  src = src.replace(find, () => replacement);
}

swap(
  "  downloadDocumentFile,\n} from '../util/queries/documents';",
  "  downloadDocumentFile,\n  openFile,\n} from '../util/queries/documents';",
);

swap(
  '  due_date?: string | null;\n};',
  '  due_date?: string | null;\n  accepted_file_types?: string;\n};',
);

swap(
  '// Documents that still need action float to the top',
  `const PICKER_TYPES: Record<string, string[]> = {
  pdf: [types.pdf],
  word: [types.doc, types.docx],
  csv: [types.csv],
  pdf_and_word: [types.pdf, types.doc, types.docx],
  any: [types.pdf, types.doc, types.docx, types.csv],
};

const isPdf = (name?: string | null) => !!name?.toLowerCase().endsWith('.pdf');

// Documents that still need action float to the top`,
);

swap(
  /const \[res\] = await pick\(\{\s*type: \[types\.pdf\],/,
  `const accepted =
        allDocs.find(d => d.id === id)?.accepted_file_types ?? 'pdf';

      const [res] = await pick({
        type: PICKER_TYPES[accepted] ?? [types.pdf],`,
);

swap('Please choose a smaller PDF.', 'Please choose a smaller file.');
swap("res.name ?? 'document.pdf'", "res.name ?? 'document'");
swap('Please try another PDF.', 'Please try another file.');
swap(
  "type: 'application/pdf',",
  "type: res.type ?? 'application/octet-stream',",
);

// Review modal: only PDFs can be previewed inside the app
swap(
  /\{pendingUpload && \(\s*<Pdf[\s\S]*?\/>\s*\)\}/,
  `{pendingUpload &&
              (isPdf(pendingUpload.file.name) ? (
                <Pdf
                  source={{ uri: pendingUpload.file.uri }}
                  style={styles.pdf}
                  onError={(error: any) => {
                    console.log('PDF Error:', error);
                    setUploadError(
                      'This file could not be opened. Choose a different PDF.',
                    );
                  }}
                />
              ) : (
                <View className="flex-1 items-center justify-center px-8">
                  <FileText color={themeColor} size={48} />
                  <Text className="mt-3 text-center" style={{ color: INK }}>
                    {pendingUpload.file.name}
                  </Text>
                </View>
              ))}`,
);

// View modal: Word and CSV open in another app
swap(
  ') : localPdfPath ? (',
  `) : localPdfPath && !isPdf(localPdfPath) ? (
              <View className="flex-1 items-center justify-center">
                <FileText color={themeColor} size={48} />
                <Pressable
                  onPress={() =>
                    openFile(localPdfPath).catch(() =>
                      showToast('No app can open this file.', 'error'),
                    )
                  }
                  className="mt-4 px-5 py-3 rounded-xl"
                  style={{ backgroundColor: themeColor }}
                >
                  <Text className="text-white font-semibold">Open file</Text>
                </Pressable>
              </View>
            ) : localPdfPath ? (`,
);

swap(/PDF preview(?=\s*<\/Text>)/, 'File preview');

fs.writeFileSync(
  file,
  original.includes('\r\n') ? src.replace(/\n/g, '\r\n') : src,
);
console.log('Updated ' + file);
