import {exportFileNativeOrWeb} from '@vyaj/security';

export function downloadBytes(bytes: Uint8Array, fileName: string, mimeType: string): 'android-share' | 'web-download' {
  return exportFileNativeOrWeb(bytes, fileName, mimeType);
}

export function downloadText(content: string, fileName: string, mimeType: string): 'android-share' | 'web-download' {
  return exportFileNativeOrWeb(new TextEncoder().encode(content), fileName, mimeType);
}
