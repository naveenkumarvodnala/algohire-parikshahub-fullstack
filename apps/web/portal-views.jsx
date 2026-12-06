import React from 'react';

export const demoSteps = [
  'Creating sample candidate',
  'Assigning examination centre',
  'Generating admit card',
  'Processing sample answer sheet',
  'Calculating examination results',
  'Displaying the completed candidate dashboard',
];

export function CandidateDashboard({ data, reference, busy, sample, onApply, onLookup, onDemo, children }) {
  const milestones = [
    [Boolean(data), 'Application submitted', 'Application registration'],
    [Boolean(data?.allocation), 'Centre assigned', data ? 'Centre assignment pending' : 'Centre assignment'],
    [data?.card.status === 'completed', 'Admit card ready', data ? 'Admit card ' + (cardMessages[data.card.status]?.[0].toLowerCase() ?? 'status unavailable') : 'Admit card'],
    [Boolean(data?.results.length), 'Results published', data ? 'Results pending' : 'Examination results'],
  ];
  return <section className="examination-dashboard" aria-labelledby="portal-title">
    <header className="page-heading dashboard-heading">
      <h1 id="portal-title" tabIndex={-1}>My Examination</h1>
      <p><span className="desktop-description">Track your examination in three simple steps.</span><span className="mobile-description">Your application progress</span></p>
    </header>
    <div className="dashboard-columns">
      <div className="dashboard-primary">
        <section className="application-banner" aria-label="Application status">
          <div>
            <h2>{data ? <><span className="desktop-description" aria-hidden="true">✓ </span>Application submitted</> : 'Find your application'}</h2>
            <p className={data && !sample ? 'desktop-description' : undefined}>{sample ? 'Synthetic sample · Fee waived' : data ? 'Your application has been successfully registered.' : 'Use your application reference and private access key to see your progress.'}</p>
          </div>
          {data ? <p className="application-reference">Reference: <strong>{reference}</strong></p> : <div className="application-actions">
            <button type="button" disabled={busy} onClick={onLookup}>My Application</button>
            <button type="button" className="secondary" disabled={busy} onClick={onApply}>Apply for Exam</button>
          </div>}
        </section>
        {children}
      </div>
      <aside className="dashboard-aside" aria-label="Examination journey and sample exam">
        <section className="journey-panel" aria-labelledby="journey-title">
          <h2 id="journey-title">Examination journey</h2>
          <p>Your progress through the exam process.</p>
          <ul className="journey-milestones">
            {milestones.map(([complete, label, pending]) => <li key={label} className={complete ? 'complete' : ''}>
              <span aria-hidden="true">{complete ? '✓' : '○'}</span>{complete ? label : pending}
            </li>)}
          </ul>
        </section>
        <section className="sample-panel" aria-labelledby="sample-title">
          <h2 id="sample-title">Try Sample Examination</h2>
          <p>For reviewers: explore registration, allocation, admit card and results with synthetic data.</p>
          <button type="button" disabled={busy} onClick={onDemo}>Try Sample Examination</button>
        </section>
      </aside>
    </div>
  </section>;
}

export function DemoProgress({ stage }) {
  return <ol className="demo-progress" aria-label="Sample examination progress">
    {demoSteps.map((step, index) => <li key={step} data-state={index < stage ? 'done' : index === stage ? 'current' : 'pending'}
      aria-current={index === stage ? 'step' : undefined}>
      <span aria-hidden="true">{index < stage ? '✓' : index + 1}</span>{step}
      {index < stage && <span className="sr-only"> complete</span>}
    </li>)}
  </ol>;
}

const cardMessages = {
  completed: ['Ready', 'Your admit card is available for download.'],
  queued: ['Generating', 'Your admit card is being prepared. Check again shortly.'],
  failed: ['Failed', 'Your admit card could not be generated. Contact the exam operator.'],
  not_requested: ['Pending', 'Your admit card will be available once the exam operator issues it.'],
};

function Stage({ number, title, status, ready, children }) {
  return <li className="summary-item">
    <section aria-label={title}>
      <div className="summary-heading">
        <h3>{number}. {title}</h3>{status && <span className={ready ? 'status-pill ready' : 'status-pill'}>{status}</span>}
      </div>
      {children}
    </section>
  </li>;
}

function Revision({ result, label }) {
  return <>
    <dl className="metrics">
      <div><dt>Raw marks</dt><dd>{result.raw}</dd></div>
      <div><dt>Normalized score</dt><dd>{result.normalized}</dd></div>
      <div><dt>Merit rank</dt><dd>{result.rank}</dd></div>
      <div><dt>Answer-key revision</dt><dd>{result.version}</dd></div>
    </dl>
    <details className="marks-detail">
      <summary>{label}</summary>
      <p><strong>Revision reason:</strong> {result.reason}</p>
      <ol className="marks" aria-label="Question-wise marks">{result.marks.map((mark, index) => <li key={index}>{mark}</li>)}</ol>
    </details>
  </>;
}

export function CandidateCards({ data, onDownload, downloadBusy, downloadFeedback }) {
  const [label, description] = cardMessages[data?.card.status] ?? ['Status unavailable', 'Open My Application to see your admit card status.'];
  const [latest, ...previous] = [...(data?.results ?? [])].reverse();
  return <ol className="candidate-summary" aria-label="Candidate examination stages">
    <Stage number={1} title="Examination Centre" status={data && (data.allocation ? 'Assigned' : 'Pending')} ready={Boolean(data?.allocation)}>
      {data?.allocation ? <>
        <p className="desktop-description">Your examination centre has been assigned.</p>
        <dl className="metrics centre-metrics desktop-description">
          <div><dt>Centre ID</dt><dd>{data.allocation.centre_id}</dd></div>
          <div><dt>Shift</dt><dd>Shift {data.allocation.shift}</dd></div>
          <div><dt>Seat number</dt><dd>{data.allocation.seat_no}</dd></div>
        </dl>
        <p className="mobile-description">Assigned · {data.allocation.centre_id} · Shift {data.allocation.shift} · Seat {data.allocation.seat_no}</p>
      </> : <p>{data ? 'Your examination centre has not been assigned yet. Please check again later.' : 'Open My Application to check your centre and seat.'}</p>}
    </Stage>
    <Stage number={2} title="Admit Card" status={data && label} ready={data?.card.status === 'completed'}>
      <p className={data ? 'desktop-description' : undefined}>{description}</p>
      {data && <p className="mobile-description">{label} · {data.card.status === 'completed' ? 'Download your PDF' : description}</p>}
      {data?.card.status === 'completed' && <button className="download-card" type="button" disabled={downloadBusy} onClick={() => onDownload(data)}>Download Admit Card</button>}
      {downloadFeedback}
    </Stage>
    <Stage number={3} title="Examination Results" status={data && (latest ? 'Published' : 'Not published')} ready={Boolean(latest)}>
      {latest ? <><p className="mobile-description">Published</p><Revision result={latest} label="View Detailed Marks" /></> : data ? <>
        <p className="desktop-description">Your results will appear here after publication.</p>
        <p className="mobile-description">Not published yet</p>
      </> : <p>Open My Application to see published results.</p>}
      {previous.length > 0 && <details className="revision-history">
        <summary>Earlier revisions ({previous.length})</summary>
        {previous.map(result => <div className="revision" key={result.version}>
          <h4>Answer-key revision {result.version}</h4>
          <Revision result={result} label={`View detailed marks for revision ${result.version}`} />
        </div>)}
      </details>}
    </Stage>
  </ol>;
}

export function Field({ name, label, error, hint, children }) {
  const description = [hint && name + '-hint', error && name + '-error'].filter(Boolean).join(' ');
  return <div className="field">
    <label htmlFor={name}>{label}</label>
    {React.cloneElement(children, { id: name, 'aria-invalid': error ? true : undefined, 'aria-describedby': description || undefined })}
    {hint && <small id={name + '-hint'}>{hint}</small>}
    {error && <p className="field-error" id={name + '-error'}>{error}</p>}
  </div>;
}
