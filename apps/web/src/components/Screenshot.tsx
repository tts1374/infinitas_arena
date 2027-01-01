import { useState } from "react";

interface ScreenshotProps {
  src: string;
  alt: string;
  className: string;
  width: number;
  height: number;
  fallbackLabel?: string;
}

const xmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

export function Screenshot({ src, alt, className, width, height, fallbackLabel = alt }: ScreenshotProps) {
  const [hasFailed, setHasFailed] = useState(false);
  let imageSrc = src;
  if (hasFailed) {
    const label = fallbackLabel.replace(/[&<>]/g, (character) => xmlEntities[character] ?? character);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect fill="#2d2d30" width="100%" height="100%"/><text fill="#d1d5db" font-size="16" font-family="Malgun Gothic, Noto Sans KR, Apple SD Gothic Neo, sans-serif" x="50%" y="50%" text-anchor="middle">${label}</text></svg>`;
    imageSrc = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }

  return <img src={imageSrc} alt={alt} className={className} onError={() => setHasFailed(true)} />;
}
