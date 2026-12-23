import { Capacitor, registerPlugin } from '@capacitor/core';

type ChronicleFile = { blob: Blob; fileName: string };
type PickerInput = { fileName: string; payload: string };
export type ChroniclePresenter = {
  platform: () => string;
  browser: (file: ChronicleFile) => void;
  native: (input: PickerInput) => Promise<{ saved: boolean }>;
};
const picker = registerPlugin<{ save(input: PickerInput): Promise<{ saved: boolean }> }>('ChronicleFiles');
const platform: ChroniclePresenter = {
  platform: () => Capacitor.getPlatform(),
  native: input => picker.save(input),
  browser: ({ blob, fileName }) => {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    try { document.body.append(link); link.click(); }
    finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1_000); }
  },
};

/** Web just starts a download. Android waits for a real user-selected document and completed write. */
export async function presentChronicle(file: ChronicleFile, via = platform): Promise<'started' | 'saved' | 'cancelled'> {
  if (via.platform() !== 'android') { via.browser(file); return 'started'; }
  const response = await via.native({ fileName: file.fileName, payload: await file.blob.text() });
  return response.saved ? 'saved' : 'cancelled';
}
