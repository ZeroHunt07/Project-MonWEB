import QRCode from 'qrcode';
import {useEffect, useRef} from 'react';

interface QrCodeBoxProps {
  value: string;
  size?: number;
}

export function QrCodeBox({value, size = 148}: QrCodeBoxProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    void QRCode.toCanvas(canvas, value, {
      width: size,
      margin: 1,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    });
  }, [size, value]);

  return (
    <div className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2">
      <canvas ref={canvasRef} width={size} height={size} aria-label="QR code for watch link" />
    </div>
  );
}
