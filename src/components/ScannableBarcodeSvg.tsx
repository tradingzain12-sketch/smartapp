import { useMemo } from 'react';
import { encodeCode128B } from '../utils/barcodeGenerator';

interface ScannableBarcodeSvgProps {
  value: string;
  height?: number;
  showText?: boolean;
  className?: string;
}

export function ScannableBarcodeSvg({
  value,
  height = 48,
  showText = true,
  className = 'w-full max-w-[220px] h-auto',
}: ScannableBarcodeSvgProps) {
  const encoded = useMemo(() => encodeCode128B(value), [value]);
  const textHeight = showText ? 14 : 0;
  const totalHeight = height + textHeight;

  return (
    <svg
      viewBox={`0 0 ${encoded.totalModules} ${totalHeight}`}
      className={className}
      role="img"
      aria-label={`Scannable Code 128 barcode for ${encoded.normalizedValue}`}
      shapeRendering="crispEdges"
    >
      <rect x={0} y={0} width={encoded.totalModules} height={totalHeight} fill="#FFFFFF" />
      {encoded.bars.map((bar, idx) => (
        <rect
          key={`${bar.x}-${idx}`}
          x={bar.x}
          y={2}
          width={bar.width}
          height={height - 4}
          fill="#000000"
        />
      ))}
      {showText && (
        <text
          x={encoded.totalModules / 2}
          y={height + 10}
          textAnchor="middle"
          fill="#000000"
          fontSize="10"
          fontFamily="monospace"
          fontWeight="600"
        >
          {encoded.normalizedValue}
        </text>
      )}
    </svg>
  );
}
