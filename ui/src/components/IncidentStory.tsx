import { useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, ChevronRight, X, ZoomIn } from 'lucide-react';
import { FulcrumMascotIcon } from './FulcrumMascot';
import { PixelIcon } from './PixelIcon';

const steps = [
  {
    name: 'Slack',
    title: 'Catch the alert',
    summary:
      'The payment service starts failing. Lory posts the alert in Slack so the on-call engineer can start investigating.',
    shot: 'slack-alert.jpg',
    alt: 'Slack notification for the payment failure',
  },
  {
    name: 'Service map',
    title: 'Trace the impact',
    summary:
      'Checkout depends on payments. The map shows which requests could fail and which services still work.',
    shot: 'live-service-map.png',
    alt: 'Service map with the payment outage highlighted',
  },
  {
    name: 'Lory',
    title: 'Find the change',
    summary:
      'Lory compares the error spike with commit 14d3432. The new configuration points to a signing profile that doesn’t exist.',
    shot: 'ask-lory-copilot.png',
    alt: 'Lory’s investigation with evidence and review controls',
  },
  {
    name: 'GitHub',
    title: 'Review the fix',
    summary:
      'The proposed pull request restores the previous signing profile. An engineer checks the diff and decides whether to merge.',
    shot: 'github-fix-pr.jpg',
    alt: 'GitHub pull request for the payment configuration fix',
  },
];
function Preview({ index }: { index: number }) {
  switch (index) {
    case 0:
      return (
        <>
          <div className="case-message">
            <FulcrumMascotIcon size={36} mood="alert" />
            <strong>
              Fulcrum <small>APP</small>
            </strong>
            <span>#incidents</span>
          </div>
          <div className="case-alert">
            <small>Critical · Online Boutique</small>
            <b>Payment requests are failing</b>
            <p>95% of requests to the payment service returned an error. Checkout may be affected.</p>
          </div>
          <div className="case-trail">
            <PixelIcon name="checkout" /> Checkout <ArrowRight size={15} />
            <PixelIcon name="payments" /> Payments
          </div>
        </>
      );
    case 1:
      return (
        <>
          <strong>Request errors by service</strong>
          {['Payments', 'Checkout', 'Catalog', 'Cart'].map((name, i) => (
            <div key={name} className="case-rate">
              <span>{name}</span>
              <div>
                <i style={{ width: i < 2 ? '95%' : '2px' }} />
              </div>
              {i < 2 ? '95%' : '0%'}
            </div>
          ))}
        </>
      );
    case 2:
      return (
        <>
          <div className="case-message">
            <FulcrumMascotIcon size={34} mood="investigating" />
            <strong>Lory</strong>
            <span>Investigation</span>
          </div>
          <p>The payment service can’t load the signing profile introduced in the latest deployment.</p>
          <div className="case-code">
            <small>GitHub · 14d3432</small>
            <code>payment-config.json</code>
            <code className="case-red">signingProfile = v9-missing</code>
          </div>
        </>
      );
    default:
      return (
        <>
          <div className="case-message">
            <img width="27" height="27" src="/logos/github-white.png" alt="" />
            <strong>Pull request #6</strong>
          </div>
          <p>Restore the working signing profile for payments.</p>
          <div className="case-code">
            <small>payment-config.json</small>
            <code className="case-red">− signingProfile: v9-missing</code>
            <code className="case-green">+ signingProfile: v2-prod</code>
          </div>
        </>
      );
  }
}

export function IncidentStory({ open }: { open: () => void }) {
  const [step, choose] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = steps[step];
  return (
    <section id="live-proof" className="night-section">
      <div className="night-intro">
        <span className="night-tag">02 / Incident walkthrough</span>
        <h2>
          From a Slack alert to a <em>reviewed fix.</em>
        </h2>
        <p>Follow one payment outage in Online Boutique. Inspect the recorded evidence at each step.</p>
      </div>
      <div className="case-layout">
        <div className="case-steps">
          {steps.map((s, i) => (
            <button
              type="button"
              key={s.name}
              className="story-step"
              aria-pressed={step === i}
              onClick={() => choose(i)}
            >
              <span>0{i + 1}</span>
              <div>
                <b>{s.title}</b>
                {i === step && <p>{s.summary}</p>}
              </div>
              <ChevronRight size={18} />
            </button>
          ))}
          <button className="night-link" onClick={open}>
            Open Slack &amp; PRs <ArrowUpRight size={16} />
          </button>
        </div>
        <div className="case-stage">
          <div className="case-console">
            <div className="case-top">
              <span aria-hidden="true">▪ ▪ ▪</span>
              {current.name}
              <small>Incident record</small>
            </div>
            <div className="case-body" aria-live="polite">
              <Preview index={step} />
            </div>
            <div className="case-bottom">
              <button onClick={() => dialog.current?.showModal()}>
                <ZoomIn size={15} />
                Inspect screenshot
              </button>
              <button onClick={() => choose((step + 1) % steps.length)}>
                {step === 3 ? 'Replay' : 'Next step'} <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>
      <dialog
        className="case-dialog"
        ref={dialog}
        aria-label={current.alt}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <div>
          <strong>
            {current.name} · {current.title}
          </strong>
          <button aria-label="Close screenshot preview" onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
        </div>
        <img loading="lazy" src={'/assets/' + current.shot} alt={current.alt} />
      </dialog>
    </section>
  );
}
