import React, { useMemo } from "react";
import qrcode from "qrcode-generator";

const QUIET_ZONE = 4; // modules of white border, as the QR spec asks

// A QR code drawn as SVG in the browser (no external image service: the CSP
// only allows our own scripts and images from known hosts). One path with a
// 1x1 square per dark module; crispEdges keeps the modules sharp.
export default function QrCode({ value, label, size = 128, className = "" }) {
  const { side, path } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let d = "";
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) {
          d += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
        }
      }
    }
    return { side: count + QUIET_ZONE * 2, path: d };
  }, [value]);

  return (
    <svg
      className={`ob-qr ${className}`.trim()}
      viewBox={`0 0 ${side} ${side}`}
      width={size}
      height={size}
      role="img"
      aria-label={label}
      data-qr-value={value}
      shapeRendering="crispEdges"
    >
      <rect width={side} height={side} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
