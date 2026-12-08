import { useId } from 'react';

interface Props {
  size?: number;
  className?: string;
  title?: string;
}

/**
 * The Fulcrum brand mark: a navy geometric badge with the teal accent, from
 * assets/logo-mark.svg. Rendered inline (not as an <img>) so it scales crisply,
 * inherits the surrounding layout, and needs no network fetch.
 *
 * The source SVG uses a mask to cut the face out of the navy body, which keeps
 * the mark legible on both the dark console and light surfaces.
 */
export function FulcrumMark({ size = 24, className, title }: Props) {
  // The face cutout is a mask, and SVG ids are document-global. A hardcoded id
  // would make every mark on the page share the first one's mask, so scope it.
  const maskId = `fulcrum-face-${useId().replace(/:/g, '')}`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 220 220"
      width={size}
      height={size}
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <mask id={maskId}>
          <rect x="0" y="0" width="220" height="220" fill="#fff" />
          <path
            d="M110,64 C104,54 92,49 81,53 C66,58 62,79 68,97 C74,114 91,124 110,130 C129,124 146,114 152,97 C158,79 154,58 139,53 C128,49 116,54 110,64 Z"
            fill="#000"
          />
        </mask>
      </defs>
      <path
        d="M110,166 C88,156 60,156 40,164 L40,188 C60,180 86,180 110,190 C134,180 160,180 180,188 L180,164 C160,156 132,156 110,166 Z"
        fill="#3b82f6"
      />
      <path
        d="M110,52 C101,36 87,28 72,31 C51,35 43,58 46,89 C48,126 71,160 110,170 C149,160 172,126 174,89 C177,58 169,35 148,31 C133,28 119,36 110,52 Z"
        fill="#101f4b"
        mask={`url(#${maskId})`}
      />
      <line x1="90" y1="86" x2="130" y2="86" stroke="#14c9a6" strokeWidth="3" />
      <circle cx="90" cy="86" r="12" fill="#101f4b" />
      <circle cx="130" cy="86" r="12" fill="#101f4b" />
      <circle cx="90" cy="86" r="5" fill="#14c9a6" />
      <circle cx="130" cy="86" r="5" fill="#14c9a6" />
      <path d="M104,100 L116,100 L110,113 Z" fill="#14c9a6" />
    </svg>
  );
}