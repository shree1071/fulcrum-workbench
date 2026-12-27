import { PixelSkyline } from './PixelSkyline';
import { useState } from 'react';
import {
  Activity,
  ChartNoAxesCombined,
  FileTerminal,
  GitBranch,
} from 'lucide-react';
import { FulcrumMascotIcon } from './FulcrumMascot';
import './lory-welcome.css';

const starters = [
  {
    label: 'Service health',
    Icon: Activity,
    color: '#75dabb',
    prompt:
      'Check Google Online Boutique health, firing alerts, and capture CPU/memory/restart snapshots',
  },
  {
    label: 'Memory spikes',
    Icon: ChartNoAxesCombined,
    color: '#b5a0ff',
    prompt:
      'Capture a 30-minute snapshot of Online Boutique memory spikes and active alerts',
  },
  {
    label: 'Checkout failures',
    Icon: GitBranch,
    color: '#ff966e',
    prompt: 'Why is checkoutservice crash-looping after the last rollout?',
  },
  {
    label: 'Payment logs',
    Icon: FileTerminal,
    color: '#84bbff',
    prompt: 'Show me the error logs for paymentservice in the last 30 minutes',
  },
];

export function LoryScene({ wide = false }: { wide?: boolean }) {
  const [pet, setPet] = useState(0);
  return (
    <div className="lory-sky">
      <PixelSkyline wide={wide} />

      <button
        type="button"
        className="lory-pet"
        aria-label="Pet Lory"
        title="Pet Lory"
        onClick={() => setPet((n) => n + 1)}
      >
        <span key={pet} className={pet ? 'lory-hop' : ''}>
          <FulcrumMascotIcon size={80} trackMouse />
          {pet > 0 && (
            <svg className="lory-heart" viewBox="0 0 9 8" aria-hidden="true">
              <path
                fill="#ff8669"
                d="M1 0h3v1h1V0h3v1h1v3H8v1H7v1H6v1H5v1H4V7H3V6H2V5H1V4H0V1h1z"
              />
            </svg>
          )}
        </span>
      </button>
    </div>
  );
}

export function LoryWelcome({ typing }: { typing: boolean }) {
  return (
    <div className="lory-welcome">
      <LoryScene />
      <h1>
        What should we investigate
        {typing ? <span className="lory-caret">?</span> : '?'}
      </h1>
    </div>
  );
}

export function LoryStarters({ pick }: { pick: (q: string) => void }) {
  return (
    <div className="lory-starters">
      {starters.map(({ label, Icon, color, prompt }) => (
        <button
          type="button"
          key={label}
          title={prompt}
          onClick={() => pick(prompt)}
        >
          <Icon size={15} color={color} />
          {label}
        </button>
      ))}
    </div>
  );
}
