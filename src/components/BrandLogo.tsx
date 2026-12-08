import { useState } from 'react';

interface BrandLogoProps {
  height?: 28 | 32 | 48;
  className?: string;
}

const HEIGHT_CLASS: Record<28 | 32 | 48, string> = {
  28: 'h-7',
  32: 'h-8',
  48: 'h-12',
};

export function BrandLogo({ height = 32, className = '' }: BrandLogoProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <span
        className={`font-bold text-slate-900 tracking-tight whitespace-nowrap leading-none ${
          height === 48 ? 'text-xl' : height === 32 ? 'text-base' : 'text-sm'
        } ${className}`}
      >
        TJ Wang
      </span>
    );
  }

  return (
    <img
      src="/brand/tjw-logo.png"
      alt="TJ Wang"
      onError={() => setFailed(true)}
      className={`${HEIGHT_CLASS[height]} w-auto object-contain shrink-0 ${className}`}
    />
  );
}
