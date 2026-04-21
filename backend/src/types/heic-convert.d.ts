declare module 'heic-convert' {
  interface ConvertOptions {
    buffer: Buffer;
    format: 'JPEG' | 'PNG';
    quality?: number;
  }

  export default function heicConvert(options: ConvertOptions): Promise<Buffer | Uint8Array>;
}
